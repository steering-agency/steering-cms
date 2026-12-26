/**
 * A hold on outbound delivery, for a restored database. It is a row in the
 * database itself, so a restored copy stays silent however it is started.
 * While it is there no job runs, neither on the timer nor on request, and no
 * job is returned or deleted. New edits still queue jobs. A person ends the
 * hold with `pnpm ops:jobs release`.
 *
 * This file must load without any environment variable.
 */
import type { Payload } from "payload";
import { originOf } from "./logger";

export const HOLD_KEY = "cms:outbound-hold";
export const HELD_MESSAGE = "Outbound delivery is on hold after a restore.";

/**
 * Written by a restore, in the same transaction as the restored rows. It notes
 * the newest job, to tell the jobs of the backup from later ones.
 */
export const HOLD_SQL = `INSERT INTO public.payload_kv (key, data)
VALUES ('${HOLD_KEY}', jsonb_build_object('heldAt', now(), 'lastJobId',
  (SELECT COALESCE(max(id), 0) FROM public.payload_jobs)))
ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data;`;

export const isHeld = (payload: Payload): Promise<boolean> =>
  payload.kv.has(HOLD_KEY);

type Result = { rows: Record<string, unknown>[]; rowCount: number | null };
type Query = (text: string, values?: unknown[]) => Promise<Result>;
export type HoldPool = {
  query: Query;
  connect: () => Promise<{ query: Query; release: () => void }>;
};

const UNFINISHED = "completed_at IS NULL AND has_error IS NOT TRUE";
const HOLD_ROW = "SELECT data FROM public.payload_kv WHERE key = $1";

type HoldData = { heldAt?: string; lastJobId?: number };

export type Held = {
  since: string | null;
  /** Unfinished jobs that came with the backup: not running, marked running. */
  waiting: number;
  running: number;
  /** Queued by edits made during the hold. */
  queuedSince: number;
  /** Finished, failed or cancelled. Kept, and never run again. */
  finished: number;
  targets: {
    site: string | null;
    origin: string | null;
    active: boolean;
    jobs: number;
  }[];
};

/** What is on hold, changing nothing. `null` when there is no hold. */
export async function describeHeld(pool: HoldPool): Promise<Held | null> {
  const hold = (await pool.query(HOLD_ROW, [HOLD_KEY])).rows[0];
  if (!hold) return null;
  const { heldAt, lastJobId } = (hold.data ?? {}) as HoldData;

  const [counts] = (
    await pool.query(
      `SELECT
         count(*) FILTER (WHERE ${UNFINISHED} AND processing IS NOT TRUE
                            AND ($1::int IS NULL OR id <= $1)) AS waiting,
         count(*) FILTER (WHERE processing IS TRUE) AS running,
         count(*) FILTER (WHERE ${UNFINISHED} AND processing IS NOT TRUE
                            AND id > $1) AS queued_since,
         count(*) FILTER (WHERE NOT (${UNFINISHED}) AND processing IS NOT TRUE)
           AS finished
       FROM public.payload_jobs`,
      [lastJobId ?? null],
    )
  ).rows;

  const { rows } = await pool.query(
    `SELECT s.slug, s.revalidate_url, s.active, count(*) AS jobs
       FROM public.payload_jobs j
       LEFT JOIN public.sites s ON s.id::text = j.input->>'siteId'
      WHERE ${UNFINISHED}
      GROUP BY s.slug, s.revalidate_url, s.active
      ORDER BY s.slug`,
  );

  return {
    since: heldAt ?? null,
    waiting: Number(counts!.waiting),
    running: Number(counts!.running),
    queuedSince: Number(counts!.queued_since),
    finished: Number(counts!.finished),
    targets: rows.map((row) => ({
      site: row.slug === null ? null : String(row.slug),
      // The origin only: a path or query can carry a token.
      origin: originOf(String(row.revalidate_url ?? "")) ?? null,
      active: row.active !== false,
      jobs: Number(row.jobs),
    })),
  };
}

/**
 * Ends the hold in one transaction. Jobs marked running go back to waiting.
 * `discard` then cancels the unfinished jobs that came with the backup; it
 * deletes nothing, and leaves jobs queued since the hold to be sent. Returns
 * `null`, changing nothing, when there is no hold.
 */
export async function releaseHold(
  pool: HoldPool,
  choice: "send" | "discard",
): Promise<{ returned: number; discarded: number } | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const hold = (await client.query(`${HOLD_ROW} FOR UPDATE`, [HOLD_KEY]))
      .rows[0];
    if (!hold) {
      await client.query("ROLLBACK");
      return null;
    }
    const { lastJobId } = (hold.data ?? {}) as HoldData;
    const returned = await client.query(
      "UPDATE public.payload_jobs SET processing = false, updated_at = now() WHERE processing IS TRUE",
    );
    const discarded =
      choice === "discard"
        ? await client.query(
            `UPDATE public.payload_jobs
                SET has_error = true, wait_until = NULL, updated_at = now(),
                    error = '{"cancelled":true,"message":"Discarded when the restore hold was released."}'
              WHERE ${UNFINISHED} AND ($1::int IS NULL OR id <= $1)`,
            [lastJobId ?? null],
          )
        : null;
    await client.query("DELETE FROM public.payload_kv WHERE key = $1", [
      HOLD_KEY,
    ]);
    await client.query("COMMIT");
    return {
      returned: returned.rowCount ?? 0,
      discarded: discarded?.rowCount ?? 0,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
