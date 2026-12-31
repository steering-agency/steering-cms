/**
 * A bulk edit while another writer is taking the same unique value. The test
 * holds that writer open, and lets it commit only after the database shows the
 * edit waiting for it.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { defaultLocaleOf } from "@/lib/locales";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";

type Client = {
  query: (
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
  release: () => void;
};

type BulkResult = {
  status: number;
  saved: number[];
  failed: number[];
  messages: string;
};

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("bulk edits beside a concurrent writer", () => {
  let payload: Payload;
  let token: string;
  let siteA: number;
  let siteB: number;
  let counter = 0;
  const suffix = Date.now();
  const unique = (name: string) => `bulk-${name}-${suffix}-${(counter += 1)}`;

  const createSite = async (name: string) =>
    (
      await payload.create({
        collection: "sites",
        data: {
          name,
          slug: `${name}-${suffix}`,
          locales: ["fa", "en"],
          defaultLocale: "en",
        },
        overrideAccess: true,
      })
    ).id;

  beforeAll(async () => {
    payload = await getTestPayload();
    siteA = await createSite("bulk-a");
    siteB = await createSite("bulk-b");
    const email = `super-bulk-${suffix}@example.com`;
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

  /** A transaction of another writer, left open until the test ends it. */
  const otherWriter = async (text: string, values: unknown[]) => {
    const client = await connect();
    await client.query("BEGIN");
    await client.query(text, values);
    const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0]!
      .pid;
    let open = true;
    const end = async (statement: "COMMIT" | "ROLLBACK") => {
      if (!open) return;
      open = false;
      await client.query(statement);
      client.release();
    };
    return {
      /** Resolves once the database reports a session waiting for this one. */
      blocksSomeone: async () => {
        const watcher = await connect();
        try {
          for (let i = 0; i < 300; i += 1) {
            const { rows } = await watcher.query(
              `SELECT count(*)::int AS n FROM pg_stat_activity
                WHERE $1 = ANY (pg_blocking_pids(pid))`,
              [pid],
            );
            if (Number(rows[0]!.n) > 0) return;
            await pause(50);
          }
          throw new Error("Nothing ever waited for the other writer.");
        } finally {
          watcher.release();
        }
      },
      commit: () => end("COMMIT"),
      rollback: () => end("ROLLBACK"),
    };
  };

  const bulk = async (
    collection: string,
    ids: number[],
    body: object,
  ): Promise<BulkResult> => {
    const where = ids
      .map((id, index) => `where[id][in][${index}]=${id}`)
      .join("&");
    const response = await rest(
      `/api/${collection}?locale=${defaultLocaleOf(payload.config)}&depth=0&sort=id&${where}`,
      {
        token,
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const json = (await response.json()) as {
      docs?: { id: number }[];
      errors?: {
        id?: number;
        message: string;
        data?: { errors?: { id?: number; message: string }[] };
      }[];
    };
    const errors = (json.errors ?? []).flatMap(
      (error) => error.data?.errors ?? [error],
    );
    return {
      status: response.status,
      saved: (json.docs ?? []).map((doc) => doc.id),
      failed: errors.flatMap((e) => (e.id ? [e.id] : [])),
      messages: errors.map((e) => e.message).join(" "),
    };
  };

  const column = async (text: string, values: unknown[] = []) => {
    const client = await connect();
    try {
      const { rows } = await client.query(text, values);
      return rows.map((row) => Object.values(row)[0]);
    } finally {
      client.release();
    }
  };

  /**
   * The response must match the database: every document it reports as saved
   * has the new value, and no other document does.
   */
  const expectAccurate = async (
    result: BulkResult,
    ids: number[],
    value: string,
    stored: (id: number) => Promise<unknown>,
  ) => {
    const changed = [];
    for (const id of ids) {
      if ((await stored(id)) === value) changed.push(id);
    }
    expect(changed.sort()).toEqual([...result.saved].sort());
  };

  // ---- redirects ----

  const redirect = async (site: number, from: string) =>
    (
      await payload.create({
        collection: "redirects",
        data: { from, to: "/x", type: "301", site },
      })
    ).id;

  const fromOf = async (id: number) =>
    (await column(`SELECT "from" FROM redirects WHERE id = $1`, [id]))[0];

  const holders = (site: number, from: string) =>
    column(
      `SELECT id FROM redirects WHERE site_id = $1 AND "from" = $2 ORDER BY id`,
      [site, from],
    );

  const insertRedirect = (site: number, from: string) =>
    otherWriter(
      `INSERT INTO redirects (site_id, "from", "to") VALUES ($1, $2, '/y')`,
      [site, from],
    );

  const createRedirect = async (site: number, from: string) => {
    const response = await rest("/api/redirects", {
      token,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: "/y", site }),
    });
    const json = (await response.json()) as { doc?: { id: number } };
    return { status: response.status, id: json.doc?.id };
  };

  /**
   * Runs `body` for every webhook job a redirect of this site queues, which
   * happens after the redirect is written and before it is committed.
   */
  const onRedirectJob = async (site: number, body: string) => {
    const client = await connect();
    await client.query(
      `CREATE FUNCTION test_redirect_job() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         IF NEW.input->>'collection' = 'redirects' AND NEW.input->>'siteId' = '${Number(site)}' THEN
           ${body}
         END IF;
         RETURN NEW;
       END $$`,
    );
    await client.query(
      `CREATE TRIGGER test_redirect_job BEFORE INSERT ON payload_jobs
         FOR EACH ROW EXECUTE FUNCTION test_redirect_job()`,
    );
    return {
      client,
      remove: async () => {
        await client.query("DROP TRIGGER test_redirect_job ON payload_jobs");
        await client.query("DROP FUNCTION test_redirect_job()");
        client.release();
      },
    };
  };

  /** Rows of a query, polled until it returns one. */
  const waitFor = async (text: string, values: unknown[], what: string) => {
    for (let i = 0; i < 300; i += 1) {
      const found = await column(text, values);
      if (found.length > 0) return found[0];
      await pause(50);
    }
    throw new Error(what);
  };

  /** Keeps a redirect created through the API written but not committed. */
  const pausedCreate = async (site: number, from: string) => {
    const key = 4_206_299;
    const gate = await onRedirectJob(
      site,
      `PERFORM pg_advisory_xact_lock(${key});`,
    );
    await gate.client.query("SELECT pg_advisory_lock($1)", [key]);
    const gatePid = (await gate.client.query("SELECT pg_backend_pid() AS pid"))
      .rows[0]!.pid;
    let open = true;
    const resume = async () => {
      if (!open) return;
      open = false;
      await gate.client.query("SELECT pg_advisory_unlock($1)", [key]);
    };
    const response = createRedirect(site, from);
    const creator = await waitFor(
      "SELECT pid FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid))",
      [gatePid],
      "The create never reached its job.",
    );
    return {
      response,
      resume,
      /** An edit is waiting on the row, or asking for the create's lock. */
      isWaitedFor: () =>
        waitFor(
          `SELECT pid FROM pg_stat_activity
            WHERE $1 = ANY (pg_blocking_pids(pid))
               OR (state = 'idle in transaction'
                   AND query LIKE '%pg_try_advisory_xact_lock%')`,
          [creator],
          "Nothing ever waited for the create.",
        ),
      remove: async () => {
        await resume();
        await response;
        await gate.remove();
      },
    };
  };

  const oldRedirects = async (first: string) => {
    const sites = first === "the other site" ? [siteB, siteA] : [siteA, siteB];
    const ids: number[] = [];
    for (const site of sites) {
      ids.push(await redirect(site, `/${unique("old")}`));
    }
    return {
      ids,
      inA: ids[sites.indexOf(siteA)]!,
      inB: ids[sites.indexOf(siteB)]!,
    };
  };

  // Which document the edit handles first decides what it has already written
  // when the conflict appears, so both orders are covered.
  for (const first of ["the other site", "the contested site"]) {
    it(`rolls back both sites when a redirect is created meanwhile (${first} first)`, async () => {
      const { ids, inA } = await oldRedirects(first);
      const value = `/${unique("taken")}`;
      const create = await pausedCreate(siteA, value);
      try {
        const pending = bulk("redirects", ids, { from: value });
        await create.isWaitedFor();
        await create.resume();
        const [created, result] = await Promise.all([create.response, pending]);

        expect(created.status).toBe(201);
        await expectAccurate(result, ids, value, fromOf);
        expect(result.saved).toEqual([]);
        expect(result.failed).toEqual([inA]);
        expect(result.messages).toContain("invalid: From");
        expect(await holders(siteA, value)).toEqual([created.id]);
        expect(await holders(siteB, value)).toEqual([]);
      } finally {
        await create.remove();
      }
    });

    // A writer outside this version takes no lock: the unique index stops it,
    // which ends the edit's transaction.
    it(`saves and reports nothing when an unlocked writer takes the path (${first} first)`, async () => {
      const { ids, inA } = await oldRedirects(first);
      const value = `/${unique("taken")}`;
      const writer = await insertRedirect(siteA, value);
      try {
        const pending = bulk("redirects", ids, { from: value });
        await writer.blocksSomeone();
        await writer.commit();
        const result = await pending;

        await expectAccurate(result, ids, value, fromOf);
        expect(result.status, result.messages).toBe(409);
        expect(result.saved).toEqual([]);
        expect(await holders(siteB, value)).toEqual([]);
        expect(await holders(siteA, value)).not.toContain(inA);
        expect(await holders(siteA, value)).toHaveLength(1);
      } finally {
        await writer.rollback();
      }
    });
  }

  it("saves every redirect when the other writer gives up", async () => {
    const { ids } = await oldRedirects("the other site");
    const value = `/${unique("free")}`;
    const writer = await insertRedirect(siteA, value);
    try {
      const pending = bulk("redirects", ids, { from: value });
      await writer.blocksSomeone();
      await writer.rollback();
      const result = await pending;
      expect(result.status, result.messages).toBe(200);
      await expectAccurate(result, ids, value, fromOf);
      expect(result.saved).toHaveLength(2);
    } finally {
      await writer.rollback();
    }
  });

  it("refuses the whole bulk edit when one site's redirects stay locked", async () => {
    const { ids, inA } = await oldRedirects("the other site");
    const value = `/${unique("held")}`;
    const client = await connect();
    const key = ["cms-slug:redirects", siteA];
    await client.query("SELECT pg_advisory_lock(hashtext($1), $2)", key);
    try {
      const started = Date.now();
      const result = await bulk("redirects", ids, { from: value });
      expect(Date.now() - started).toBeGreaterThanOrEqual(9_000);
      expect(result.saved).toEqual([]);
      expect(result.failed).toEqual([inA]);
      await expectAccurate(result, ids, value, fromOf);
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext($1), $2)", key);
      client.release();
    }
  });

  it("does not report a redirect saved when queuing its webhook fails", async () => {
    const id = await redirect(siteB, `/${unique("old")}`);
    const value = `/${unique("job")}`;
    const failing = await onRedirectJob(siteB, "RAISE EXCEPTION 'test';");
    try {
      const result = await bulk("redirects", [id], { from: value });
      await expectAccurate(result, [id], value, fromOf);
      expect(result.status, result.messages).toBe(409);
    } finally {
      await failing.remove();
    }
  });

  it("rolls back the bulk edit when one document conflicts", async () => {
    const value = `/${unique("existing")}`;
    await redirect(siteA, value);
    const ids = [
      await redirect(siteA, `/${unique("old")}`),
      await redirect(siteB, `/${unique("old")}`),
    ];
    const result = await bulk("redirects", ids, { from: value });
    expect(result.status).toBe(400);
    expect(result.saved).toEqual([]);
    expect(result.failed).toEqual([ids[0]]);
    await expectAccurate(result, ids, value, fromOf);
  });

  // ---- single saves beside an unlocked writer ----

  const refusal = async (method: string, path: string, body: object) => {
    const response = await rest(path, {
      token,
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await response.json()) as {
      errors?: { data?: { errors?: { path: string; message: string }[] } }[];
    };
    return {
      status: response.status,
      errors: json.errors?.[0]?.data?.errors ?? [],
    };
  };

  it("words a redirect the unique index refused like any other", async () => {
    const value = `/${unique("index")}`;
    const writer = await insertRedirect(siteA, value);
    try {
      const pending = refusal("POST", "/api/redirects", {
        from: value,
        to: "/y",
        site: siteA,
      });
      await writer.blocksSomeone();
      await writer.commit();
      const result = await pending;
      expect(result.status).toBe(400);
      expect(result.errors).toEqual([
        { path: "from", message: "A redirect from this path already exists." },
      ]);
    } finally {
      await writer.rollback();
    }
  });

  // ---- slugs ----

  const page = async (site: number, slug: string) => {
    const created = await payload.create({
      collection: "pages",
      locale: "en",
      data: { title: slug, slug, site, _status: "published" },
    });
    await payload.update({
      collection: "pages",
      id: created.id,
      locale: "fa",
      data: { title: slug, _status: "published" },
    });
    return created.id;
  };

  const slugOf = async (id: number) =>
    (
      await column(
        "SELECT slug FROM pages_localized WHERE _parent_id = $1 AND _locale = $2",
        [id, defaultLocaleOf(payload.config)],
      )
    )[0];

  /** A published slug being taken by a writer that takes no lock. */
  const takeSlug = async (value: string) => {
    const holder = await page(siteA, unique("holder"));
    const writer = await otherWriter(
      "UPDATE pages_localized SET slug = $1 WHERE _parent_id = $2 AND _locale = $3",
      [value, holder, defaultLocaleOf(payload.config)],
    );
    return { holder, writer };
  };

  it("words a slug the unique index refused like any other", async () => {
    const id = await page(siteA, unique("old"));
    const value = unique("index");
    const { writer } = await takeSlug(value);
    try {
      const pending = refusal(
        "PATCH",
        `/api/pages/${id}?locale=${defaultLocaleOf(payload.config)}`,
        {
          slug: value,
          _status: "published",
        },
      );
      await writer.blocksSomeone();
      await writer.commit();
      const result = await pending;
      expect(result.status).toBe(400);
      expect(result.errors).toEqual([
        { path: "slug", message: "Slug already used on this site." },
      ]);
    } finally {
      await writer.rollback();
    }
  });

  // A writer outside this version (the previous image, or SQL) takes no lock,
  // so the unique index can still fail an edit part way.
  for (const first of ["the other site", "the contested site"]) {
    it(`reports no page as saved when the database fails the edit (${first} first)`, async () => {
      const sites =
        first === "the other site" ? [siteB, siteA] : [siteA, siteB];
      const ids: number[] = [];
      for (const site of sites) ids.push(await page(site, unique("old")));
      const value = unique("taken");
      const { holder, writer } = await takeSlug(value);
      try {
        const pending = bulk("pages", ids, {
          slug: value,
          _status: "published",
        });
        await writer.blocksSomeone();
        await writer.commit();
        const result = await pending;

        await expectAccurate(result, ids, value, slugOf);
        expect(result.status).toBeGreaterThanOrEqual(400);
        const siteOfValue = await column(
          "SELECT _parent_id FROM pages_localized WHERE slug_key = $1",
          [`${siteA}:${value}`],
        );
        expect(siteOfValue).toEqual([holder]);
      } finally {
        await writer.rollback();
      }
    });
  }
});
