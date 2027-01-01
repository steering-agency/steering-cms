/**
 * A database connection that drops in the middle of a save. A lock held from
 * outside stops the save part of the way through its transaction, and the
 * server ends the stopped connection. Nothing of the save may remain.
 */
import { spawn } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  newProject,
  owner,
  ownedDatabase,
  removeFolders,
  RUNNER,
} from "./backupSupport";
import { cleanUp, psql, serve, waitUntil } from "./helpers";
import { login, request } from "./seed";

let url: string;
let base: string;
let auth: string;
let site: number;
const pages: number[] = [];

beforeAll(async () => {
  const project = newProject();
  url = await ownedDatabase(project);
  base = (await serve(project, url, RUNNER)).base;
  auth = `JWT ${await login(base, owner())}`;
  const created = await request(base, auth, "POST", "/api/sites", {
    name: "alpha",
    slug: "alpha",
    defaultLocale: "en",
  });
  site = ((await created.json()) as { doc: { id: number } }).doc.id;
  for (const slug of ["one", "two", "three"]) {
    const page = await request(base, auth, "POST", "/api/pages?locale=en", {
      site,
      title: slug,
      slug,
      _status: "published",
    });
    pages.push(((await page.json()) as { doc: { id: number } }).doc.id);
  }
});

afterAll(async () => {
  await cleanUp();
  removeFolders();
});

/** Every row a page save can write. */
const written = () =>
  psql(
    url,
    `SELECT (SELECT json_agg(p ORDER BY p.id) FROM pages p),
            (SELECT json_agg(l ORDER BY l.id) FROM pages_localized l),
            (SELECT json_agg(v ORDER BY v.id) FROM _pages_v v),
            (SELECT json_agg(w ORDER BY w.id) FROM _pages_v_localized w)`,
  );

/** A transaction that holds `lock` until released. */
async function holding(lock: string) {
  const child = spawn("psql", ["-X", "-q", "-d", url], {
    stdio: ["pipe", "ignore", "ignore"],
  });
  child.stdin.write(`BEGIN; ${lock};\n`);
  await waitUntil(
    () =>
      psql(
        url,
        "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'",
      ) === "1",
    "the outside lock",
  );
  return async () => {
    const closed = new Promise((resolve) => child.on("close", resolve));
    child.stdin.end("ROLLBACK;\n");
    await closed;
  };
}

const blocked = `FROM pg_stat_activity WHERE datname = current_database()
  AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`;

/**
 * Starts `save`, waits until the lock stops it, checks that it had already
 * written to `written`, then ends its connection.
 */
async function interrupted(
  lock: string,
  written: string,
  save: () => Promise<Response>,
) {
  const release = await holding(lock);
  try {
    const response = save();
    await waitUntil(
      () => psql(url, `SELECT count(*) ${blocked}`) === "1",
      "the save to reach the lock",
    );
    expect(
      psql(
        url,
        `SELECT count(*) FROM pg_locks WHERE mode = 'RowExclusiveLock'
          AND relation = '${written}'::regclass AND pid IN (SELECT pid ${blocked})`,
      ),
      `wrote to ${written} before it stopped`,
    ).toBe("1");
    expect(psql(url, `SELECT pg_terminate_backend(pid) ${blocked}`)).toBe("t");
    return await response;
  } finally {
    await release();
  }
}

const update = (title: string) => () =>
  request(base, auth, "PATCH", `/api/pages/${pages[0]}?locale=en`, {
    title,
    _status: "published",
  });

describe("a connection dropped mid-save", () => {
  it("leaves nothing of a single save, after the page row was written", async () => {
    const before = written();
    // The version is stored after the page itself.
    const response = await interrupted(
      "LOCK TABLE _pages_v IN EXCLUSIVE MODE",
      "pages",
      update("interrupted"),
    );
    expect(response.ok).toBe(false);
    expect(written()).toBe(before);
  });

  it("leaves nothing of a new document", async () => {
    const before = written();
    const response = await interrupted(
      "LOCK TABLE _pages_v IN EXCLUSIVE MODE",
      "pages",
      () =>
        request(base, auth, "POST", "/api/pages?locale=en", {
          site,
          title: "four",
          slug: "four",
          _status: "published",
        }),
    );
    expect(response.ok).toBe(false);
    expect(written()).toBe(before);
  });

  it("leaves none of a bulk edit whose earlier documents were written", async () => {
    const before = written();
    // The third version written waits for a lock held outside, so two
    // documents are written by then, whatever order the edit takes them in.
    psql(
      url,
      `CREATE SEQUENCE drop_test_versions;
       CREATE FUNCTION drop_test_pause() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         IF nextval('drop_test_versions') = 3 THEN
           PERFORM pg_advisory_xact_lock(424242);
         END IF;
         RETURN NEW;
       END $$;
       CREATE TRIGGER drop_test_pause BEFORE INSERT ON _pages_v
         FOR EACH ROW EXECUTE FUNCTION drop_test_pause()`,
    );
    try {
      const response = await interrupted(
        "SELECT pg_advisory_xact_lock(424242)",
        "_pages_v",
        () =>
          request(
            base,
            auth,
            "PATCH",
            `/api/pages?where[id][in]=${pages.join(",")}&locale=en`,
            { title: "interrupted", _status: "published" },
          ),
      );
      expect(response.ok).toBe(false);
      expect(psql(url, "SELECT last_value FROM drop_test_versions")).toBe("3");
      expect(written()).toBe(before);
    } finally {
      psql(
        url,
        `DROP TRIGGER drop_test_pause ON _pages_v;
         DROP FUNCTION drop_test_pause;
         DROP SEQUENCE drop_test_versions`,
      );
    }
  });

  it("does not take the server down, and the next save works", async () => {
    const response = await update("after")();
    expect(response.status).toBe(200);
    expect(
      psql(
        url,
        `SELECT title FROM pages_localized WHERE _parent_id = ${pages[0]} AND _locale = 'en'`,
      ),
    ).toBe("after");
  });
});
