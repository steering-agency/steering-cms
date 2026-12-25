/**
 * A request succeeds only if the database kept what it reports. Each test
 * breaks the database part way through a change and then reads what is stored.
 */
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { beforeAll, describe, expect, it } from "vitest";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";
const REFUSED = /could not complete this change/;

type Client = {
  query: (
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
  release: () => void;
};

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const gate = () => {
  let open!: () => void;
  const passed = new Promise<void>((resolve) => (open = resolve));
  return { open, passed };
};

/** A statement that fails inside the request's transaction, then is ignored. */
async function breakTransaction(req: PayloadRequest): Promise<void> {
  const adapter = req.payload.db as unknown as PostgresAdapter;
  const id = (await req.transactionID)!;
  await adapter.sessions[id]!.db.execute(sql`SELECT 1 / 0`).catch(() => {});
}

describe("a reported save is a stored save", () => {
  let payload: Payload;
  let token: string;
  let counter = 0;
  const suffix = Date.now();
  const unique = (name: string) => `keep-${name}-${suffix}-${(counter += 1)}`;

  const createSite = async () => {
    const slug = unique("site");
    return (
      await payload.create({
        collection: "sites",
        data: {
          name: slug,
          slug,
          locales: ["fa", "en"],
          defaultLocale: "fa",
        },
        overrideAccess: true,
      })
    ).id;
  };

  beforeAll(async () => {
    payload = await getTestPayload();
    const email = `super-keep-${suffix}@example.com`;
    await payload.create({
      collection: "users",
      data: { email, password, role: "super-admin" },
      overrideAccess: true,
    });
    token = await login(payload, email, password);
  }, 120_000);

  const connect = () =>
    (
      payload.db as unknown as { pool: { connect: () => Promise<Client> } }
    ).pool.connect();

  const rows = async (text: string, values: unknown[] = []) => {
    const client = await connect();
    try {
      return (await client.query(text, values)).rows;
    } finally {
      client.release();
    }
  };

  const redirect = async (site: number) =>
    (
      await payload.create({
        collection: "redirects",
        data: { from: `/${unique("old")}`, to: "/old", type: "301", site },
      })
    ).id;

  const toOf = async (id: number) =>
    (await rows(`SELECT "to" FROM redirects WHERE id = $1`, [id]))[0]?.to;

  const jobsOf = async (site: number) =>
    (
      await rows(
        "SELECT count(*)::int AS n FROM payload_jobs WHERE input->>'siteId' = $1",
        [String(site)],
      )
    )[0]!.n as number;

  /** Makes the database refuse every webhook job of one site. */
  const failingJobs = async (site: number) => {
    await rows(
      `CREATE FUNCTION test_failing_job() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         IF NEW.input->>'siteId' = '${Number(site)}' THEN RAISE EXCEPTION 'test'; END IF;
         RETURN NEW;
       END $$`,
    );
    await rows(
      `CREATE TRIGGER test_failing_job BEFORE INSERT ON payload_jobs
         FOR EACH ROW EXECUTE FUNCTION test_failing_job()`,
    );
    return async () => {
      await rows("DROP TRIGGER test_failing_job ON payload_jobs");
      await rows("DROP FUNCTION test_failing_job()");
    };
  };

  /** No request may leave its transaction open. */
  const expectNoOpenTransaction = async () => {
    let open = -1;
    for (let i = 0; i < 100 && open !== 0; i += 1) {
      open = (
        await rows(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database()
              AND state LIKE 'idle in transaction%'`,
        )
      )[0]!.n as number;
      if (open !== 0) await pause(50);
    }
    expect(open).toBe(0);
  };

  const send = async (method: string, path: string, body?: object) => {
    const response = await rest(path, {
      token,
      method,
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    const json = (await response.json()) as {
      docs?: unknown[];
      errors?: { message: string }[];
    };
    return {
      status: response.status,
      message: json.errors?.[0]?.message ?? "",
      docs: json.docs,
    };
  };

  // ---- single saves ----

  it("refuses a save whose webhook job cannot be stored, and saves on retry", async () => {
    const site = await createSite();
    const id = await redirect(site);
    const before = await jobsOf(site);
    const restore = await failingJobs(site);
    try {
      const result = await send("PATCH", `/api/redirects/${id}`, {
        to: "/new",
      });
      expect(result.status).toBe(409);
      expect(result.message).toMatch(REFUSED);
      expect(await toOf(id)).toBe("/old");
      expect(await jobsOf(site)).toBe(before);
    } finally {
      await restore();
    }

    const retry = await send("PATCH", `/api/redirects/${id}`, { to: "/new" });
    expect(retry.status, retry.message).toBe(200);
    expect(await toOf(id)).toBe("/new");
    expect(await jobsOf(site)).toBe(before + 1);
  });

  it("refuses a create and a delete whose webhook job cannot be stored", async () => {
    const site = await createSite();
    const id = await redirect(site);
    const slug = unique("page");
    const restore = await failingJobs(site);
    try {
      const created = await send("POST", "/api/pages?locale=fa", {
        title: slug,
        slug,
        site,
        _status: "published",
      });
      expect(created.status).toBe(409);
      expect(
        await rows("SELECT 1 FROM pages_localized WHERE slug = $1", [slug]),
      ).toEqual([]);

      const deleted = await send("DELETE", `/api/redirects/${id}`);
      expect(deleted.status).toBe(409);
      expect(await toOf(id)).toBe("/old");
    } finally {
      await restore();
    }
  });

  it("refuses a publish through the local API too, keeping no version", async () => {
    const site = await createSite();
    const slug = unique("page");
    const { id } = await payload.create({
      collection: "pages",
      locale: "fa",
      data: { title: slug, slug, site, _status: "published" },
    });
    const stored = () =>
      rows(
        `SELECT l.title, (SELECT count(*)::int FROM _pages_v v WHERE v.parent_id = $1) AS versions
           FROM pages_localized l WHERE l._parent_id = $1 AND l._locale = 'fa'`,
        [id],
      );
    const before = await stored();
    const restore = await failingJobs(site);
    try {
      await expect(
        payload.update({
          collection: "pages",
          id,
          locale: "fa",
          data: { title: "changed", _status: "published" },
        }),
      ).rejects.toThrow(REFUSED);
      expect(await stored()).toEqual(before);
    } finally {
      await restore();
    }
  });

  it("refuses a save whose transaction a nested read has already ended", async () => {
    const site = await createSite();
    const id = await redirect(site);
    const hooks = payload.collections.redirects.config.hooks;
    hooks.afterChange.push(async ({ req, doc }) => {
      await breakTransaction(req);
      // Payload drops the transaction when this fails.
      await req.payload.find({ collection: "redirects", req }).catch(() => {});
      return doc;
    });
    try {
      await expect(
        payload.update({
          collection: "redirects",
          id,
          data: { to: "/new" },
        }),
      ).rejects.toThrow(REFUSED);
    } finally {
      hooks.afterChange.pop();
    }
    expect(await toOf(id)).toBe("/old");
    await expectNoOpenTransaction();
  });

  // ---- bulk edits ----

  it("saves nothing of a bulk edit when one document fails in the database", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 4; i += 1) ids.push(await redirect(await createSite()));
    const [first, broken, reader, last] = ids as [
      number,
      number,
      number,
      number,
    ];
    // In turn: one document is saved, one fails in the database, one reads,
    // and one writes afterwards.
    const saved = gate();
    const failed = gate();
    const read = gate();
    const hooks = payload.collections.redirects.config.hooks;
    hooks.afterChange.push(({ doc }) => {
      if (doc.id === first) saved.open();
      return doc;
    });
    hooks.beforeChange.push(async ({ data, originalDoc, req }) => {
      if (originalDoc?.id === broken) {
        await saved.passed;
        await breakTransaction(req);
        failed.open();
      }
      if (originalDoc?.id === reader) {
        await failed.passed;
        try {
          await req.payload.find({ collection: "redirects", req });
        } finally {
          read.open();
        }
      }
      if (originalDoc?.id === last) await read.passed;
      return data;
    });
    let refusal = "";
    try {
      await payload.update({
        collection: "redirects",
        where: { id: { in: ids } },
        data: { to: "/new" },
        // Loading each document's site makes Payload copy the transaction ID.
        depth: 1,
      });
    } catch (error) {
      refusal = (error as Error).message;
    } finally {
      hooks.afterChange.pop();
      hooks.beforeChange.pop();
    }
    const stored = [];
    for (const id of ids) stored.push(await toOf(id));
    expect(stored).toEqual(["/old", "/old", "/old", "/old"]);
    expect(refusal).toMatch(REFUSED);
    await expectNoOpenTransaction();
  });

  it("saves every document of a healthy bulk edit that loads relationships", async () => {
    const ids = [
      await redirect(await createSite()),
      await redirect(await createSite()),
      await redirect(await createSite()),
    ];
    const result = await payload.update({
      collection: "redirects",
      where: { id: { in: ids } },
      data: { to: "/new" },
      depth: 1,
    });
    expect(result.errors).toEqual([]);
    expect(result.docs).toHaveLength(3);
    for (const id of ids) expect(await toOf(id)).toBe("/new");
    await expectNoOpenTransaction();
  });

  it("saves nothing of a bulk edit when one webhook job cannot be stored", async () => {
    const sites = [await createSite(), await createSite(), await createSite()];
    const ids: number[] = [];
    for (const site of sites) ids.push(await redirect(site));
    const where = ids.map((id, i) => `where[id][in][${i}]=${id}`).join("&");
    const restore = await failingJobs(sites[1]!);
    try {
      const result = await send("PATCH", `/api/redirects?${where}`, {
        to: "/new",
      });
      expect(result.status).toBe(409);
      expect(result.docs).toBeUndefined();
      for (const id of ids) expect(await toOf(id)).toBe("/old");
    } finally {
      await restore();
    }
    await expectNoOpenTransaction();
  });
});
