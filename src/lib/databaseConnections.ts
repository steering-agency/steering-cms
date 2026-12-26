/**
 * Keeps the server running when Postgres closes its connections, for example
 * on a restart. Without a listener that error ends the process, and Payload
 * only listens on the first connection. The pool replaces lost connections.
 */
import type { Payload } from "payload";

type Emitter = {
  on(event: "error", listener: (error: { code?: unknown }) => void): unknown;
  on(event: "connect", listener: (client: Emitter) => void): unknown;
};

export function surviveDroppedConnections(payload: Payload): void {
  const { pool } = payload.db as unknown as { pool: Emitter };
  // Idle connections report to the pool, ones in use report to the client.
  pool.on("error", (error) => {
    payload.logger.warn(
      { errorCode: error.code },
      "A database connection was lost",
    );
  });
  pool.on("connect", (client) => client.on("error", () => {}));
}
