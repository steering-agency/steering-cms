import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addHarness,
  admin,
  cleanUp,
  createDatabase,
  createProject,
  migrate,
  psql,
  serve,
} from "./helpers";

describe("readiness endpoint", () => {
  let project: string;
  let database: { name: string; url: string };
  let base: string;

  beforeAll(async () => {
    project = addHarness(createProject());
    database = createDatabase();
    const result = await migrate(project, database.url).done;
    expect(result.code, result.output).toBe(0);
    base = (await serve(project, database.url)).base;
  });

  afterAll(cleanUp);

  const get = async (path: string, from = base) => {
    const started = Date.now();
    const response = await fetch(`${from}/api/${path}`, {
      signal: AbortSignal.timeout(10_000),
    });
    return {
      status: response.status,
      body: (await response.json()) as unknown,
      ms: Date.now() - started,
    };
  };

  // Longer than the endpoint caches its answer.
  const nextCheck = () => new Promise((resolve) => setTimeout(resolve, 3200));

  /** As a stopped server looks from here: connections drop and are refused. */
  const stopDatabase = () => {
    admin(`ALTER DATABASE ${database.name} ALLOW_CONNECTIONS false`);
    admin(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${database.name}'`,
    );
  };
  const startDatabase = () =>
    admin(`ALTER DATABASE ${database.name} ALLOW_CONNECTIONS true`);

  it("is ready with a migrated database", async () => {
    expect(await get("readyz")).toMatchObject({
      status: 200,
      body: { ok: true },
    });
  });

  it("fails while the database is gone, and recovers alone", async () => {
    stopDatabase();
    try {
      await nextCheck();
      const down = await get("readyz");
      expect(down).toMatchObject({
        status: 503,
        body: { ok: false, reason: "database" },
      });
      expect(down.ms).toBeLessThan(5000);
      expect((await get("healthz")).status).toBe(200);
    } finally {
      startDatabase();
    }
    await nextCheck();
    expect((await get("readyz")).status).toBe(200);
  });

  it("fails with a pending migration, and accepts a newer one", async () => {
    const newest = "name = '20261225_185340_unique_slugs_redirects'";
    psql(
      database.url,
      `CREATE TABLE held AS SELECT * FROM payload_migrations WHERE ${newest};
       DELETE FROM payload_migrations WHERE ${newest}`,
    );
    await nextCheck();
    expect(await get("readyz")).toMatchObject({
      status: 503,
      body: { ok: false, reason: "schema" },
    });

    psql(
      database.url,
      `INSERT INTO payload_migrations SELECT * FROM held; DROP TABLE held;
       INSERT INTO payload_migrations (name, batch, updated_at, created_at)
       VALUES ('29990101_000000_newer', 9, now(), now())`,
    );
    await nextCheck();
    expect((await get("readyz")).status).toBe(200);
  });

  it("reports a database that was never migrated", async () => {
    const empty = createDatabase();
    const server = await serve(project, empty.url);
    expect(await get("readyz", server.base)).toMatchObject({
      status: 503,
      body: { ok: false, reason: "schema" },
    });
    expect((await get("healthz", server.base)).status).toBe(200);
    server.kill();
  });
});
