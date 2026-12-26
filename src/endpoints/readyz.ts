/**
 * Readiness: can this process serve requests from this database? The database
 * must answer, and hold every migration this version carries. Newer migrations
 * are fine, so a rolled-back image stays ready. `/api/healthz` only says that
 * the process is up.
 */
import type { Endpoint, Payload } from "payload";
import { withTimeout } from "../lib/withTimeout";

export type Readiness = "ready" | "database" | "schema";

const DATABASE_TIMEOUT_MS = 2000;
// The endpoint is public, so it must not become a way to load Postgres.
const CACHE_MS = 3000;
// A query that never settles is given up on, so a later check can succeed.
const ABANDON_QUERY_MS = 30_000;

export function readinessCheck(
  applied: () => Promise<string[]>,
  expected: () => Promise<readonly string[]>,
  { timeoutMs = DATABASE_TIMEOUT_MS, cacheMs = CACHE_MS, now = Date.now } = {},
): () => Promise<Readiness> {
  let cached: { at: number; result: Promise<Readiness> } | undefined;
  let running: { at: number; names: Promise<string[]> } | undefined;

  // One query at a time, so a hung database does not collect waiting queries.
  const query = () => {
    if (!running || now() - running.at >= ABANDON_QUERY_MS) {
      const mine = { at: now(), names: applied() };
      running = mine;
      const done = () => {
        if (running === mine) running = undefined;
      };
      mine.names.then(done, done);
    }
    return running.names;
  };

  const evaluate = async (): Promise<Readiness> => {
    const names = await expected();
    let recorded: string[];
    try {
      recorded = await withTimeout(query(), timeoutMs, "The database");
    } catch (error) {
      // No migration table: the database answers but was never migrated.
      const missingTable = (error as { code?: unknown }).code === "42P01";
      return missingTable ? "schema" : "database";
    }
    return names.every((name) => recorded.includes(name)) ? "ready" : "schema";
  };

  return () => {
    if (!cached || now() - cached.at >= cacheMs) {
      cached = { at: now(), result: evaluate() };
    }
    return cached.result;
  };
}

type QueryPool = {
  query: (config: {
    text: string;
    query_timeout: number;
  }) => Promise<{ rows: Record<string, unknown>[] }>;
};

const checks = new WeakMap<Payload, () => Promise<Readiness>>();

function checkFor(payload: Payload): () => Promise<Readiness> {
  let check = checks.get(payload);
  if (!check) {
    const { pool } = payload.db as unknown as { pool: QueryPool };
    check = readinessCheck(
      async () => {
        const { rows } = await pool.query({
          text: "SELECT name FROM public.payload_migrations WHERE batch <> -1",
          query_timeout: DATABASE_TIMEOUT_MS,
        });
        return rows.map((row) => String(row.name));
      },
      // Loaded on first use: the configuration must load without it.
      async () =>
        (await import("../migrations/index")).migrations.map(
          ({ name }) => name,
        ),
    );
    checks.set(payload, check);
  }
  return check;
}

export const readyz: Endpoint = {
  path: "/readyz",
  method: "get",
  handler: async (req) => {
    const state = await checkFor(req.payload)();
    const ready = state === "ready";
    return Response.json(ready ? { ok: true } : { ok: false, reason: state }, {
      status: ready ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    });
  },
};
