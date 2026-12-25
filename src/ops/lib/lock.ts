/**
 * A Postgres advisory lock that lets one migration runner at a time work on a
 * database. It is held by a connection used for nothing else, so Postgres
 * releases it as soon as that connection ends, however the process stopped.
 */

export const MIGRATION_LOCK_KEY = 4_206_201;

export type SqlClient = {
  query: (
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
  on: (event: "error" | "end", listener: () => void) => unknown;
  removeListener: (event: "error" | "end", listener: () => void) => unknown;
  release: (destroy?: boolean) => void;
};

export type SqlPool = { connect: () => Promise<SqlClient> };

async function describeHolder(client: SqlClient): Promise<string> {
  const { rows } = await client.query(
    `SELECT a.pid, a.application_name, host(a.client_addr) AS address, a.backend_start
       FROM pg_locks l
       JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory' AND l.granted
        AND l.classid = 0 AND l.objid = $1::integer::oid AND l.objsubid = 1
        AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
    [MIGRATION_LOCK_KEY],
  );
  const holder = rows[0];
  if (!holder) return "a session that has just ended";
  const since =
    holder.backend_start instanceof Date
      ? holder.backend_start.toISOString()
      : String(holder.backend_start);
  return `session ${String(holder.pid)} (${String(holder.application_name || "unnamed")}, from ${String(holder.address ?? "local")}, connected since ${since})`;
}

export async function acquireMigrationLock(
  pool: SqlPool,
  options: {
    timeoutMs: number;
    /** Called if the connection holding the lock ends. Must stop the process. */
    onLost: () => void;
    log: (message: string) => void;
  },
): Promise<{ client: SqlClient; release: () => Promise<void> }> {
  const client = await pool.connect();
  client.on("error", options.onLost);
  client.on("end", options.onLost);
  const detach = () => {
    client.removeListener("error", options.onLost);
    client.removeListener("end", options.onLost);
  };

  await client.query(
    "SELECT set_config('application_name', 'cms-migrate', false)",
  );
  // The session sits idle while the migration runs on other connections.
  await client.query(
    "SELECT set_config(name, '0', false) FROM pg_settings WHERE name = 'idle_session_timeout'",
  );

  const deadline = Date.now() + options.timeoutMs;
  let announced = false;
  for (;;) {
    const { rows } = await client.query(
      "SELECT pg_try_advisory_lock($1) AS locked",
      [MIGRATION_LOCK_KEY],
    );
    if (rows[0]?.locked === true) break;
    if (Date.now() >= deadline) {
      const holder = await describeHolder(client);
      detach();
      client.release(true);
      throw new Error(
        `Timed out waiting for the migration lock, held by ${holder}. If that runner no longer exists, end its session with pg_terminate_backend.`,
      );
    }
    if (!announced) {
      options.log("Another migration runner holds the lock. Waiting.");
      announced = true;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  return {
    client,
    release: async () => {
      detach();
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]);
      client.release(true);
    },
  };
}
