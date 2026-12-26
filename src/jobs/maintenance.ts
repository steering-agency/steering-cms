/**
 * Keeps the job table small and frees jobs whose process stopped part way.
 *
 * - A running, waiting, scheduled or retrying job is never deleted.
 * - A succeeded job is deleted some days after it finished, a failed or
 *   cancelled one some days after its last change (30 and 90 by default).
 * - A job still marked running after the recovery limit is returned to
 *   waiting. It is delivered again with the same event ID. A job interrupted
 *   again after five returns is marked failed and kept, not returned.
 *
 * Nothing is returned or deleted while outbound delivery is on hold.
 */
import type { Payload } from "payload";
import { env } from "../env";
import { HELD_MESSAGE, isHeld } from "../lib/outboundHold";
import { DNS_LOOKUP_TIMEOUT_MS } from "../lib/urlPolicy";

export const MIN_RECOVERY_MS = 15 * 60_000;
const RECOVERY_MARGIN_MS = 10 * 60_000;
export const MAINTENANCE_INTERVAL_MS = 60 * 60_000;
export const JOB_SETTINGS_KEY = "cms:job-settings";
export const MAX_INTERRUPTIONS = 5;
/**
 * Jobs returned together become due this far apart. It makes it less likely
 * that a job which stops the server takes the others with it. It does not
 * isolate them.
 */
export const RECOVERY_SPACING_MS = 15_000;
const DAY_MS = 24 * 60 * 60_000;
const DELETE_BATCH = 500;

/**
 * How long a job may be marked running before it counts as interrupted: twice
 * the longest delivery plus ten minutes, and at least 15 minutes. A claim sets
 * `updated_at`, and Payload runs the jobs of a batch side by side, so every job
 * starts when it is claimed. Running a batch one job after another would break
 * that.
 */
export function recoveryLimitMs(webhookTimeoutMs: number): number {
  const longest = DNS_LOOKUP_TIMEOUT_MS + webhookTimeoutMs;
  return Math.max(MIN_RECOVERY_MS, 2 * longest + RECOVERY_MARGIN_MS);
}

export type JobSettings = {
  webhookTimeoutMs: number;
  keepSucceededDays: number;
  keepFailedDays: number;
};

const ownSettings = (): JobSettings => ({
  webhookTimeoutMs: env.WEBHOOK_TIMEOUT_MS,
  keepSucceededDays: env.CMS_JOBS_KEEP_SUCCEEDED_DAYS,
  keepFailedDays: env.CMS_JOBS_KEEP_FAILED_DAYS,
});

/** The longer of each value, so that neither side acts too early. */
export function mostCautious(own: JobSettings, recorded: unknown): JobSettings {
  const other = (recorded ?? {}) as Record<string, unknown>;
  const longer = (key: keyof JobSettings) => {
    const value = other[key];
    return typeof value === "number" && value > own[key] ? value : own[key];
  };
  return {
    webhookTimeoutMs: longer("webhookTimeoutMs"),
    keepSucceededDays: longer("keepSucceededDays"),
    keepFailedDays: longer("keepFailedDays"),
  };
}

/**
 * The settings to act on. The server records its own, because an operator
 * command can run in a container that was not given the same variables.
 */
export async function jobSettings(payload: Payload): Promise<JobSettings> {
  return mostCautious(ownSettings(), await payload.kv.get(JOB_SETTINGS_KEY));
}

export type Sql = (
  text: string,
  values?: unknown[],
) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;

export function sqlOf(payload: Payload): Sql {
  const { pool } = payload.db as unknown as { pool: { query: Sql } };
  return (text, values) => pool.query(text, values);
}

// $1 is the cutoff. Each statement repeats the whole condition, so repeated
// and parallel runs are safe.
const SUCCEEDED =
  "processing IS NOT TRUE AND has_error IS NOT TRUE AND completed_at < $1";
const FAILED =
  "processing IS NOT TRUE AND has_error IS TRUE AND updated_at < $1";

const daysBefore = (now: Date, days: number) =>
  new Date(now.getTime() - days * DAY_MS);

async function deleteWhere(sql: Sql, condition: string, before: Date) {
  let total = 0;
  for (;;) {
    const { rowCount } = await sql(
      `DELETE FROM public.payload_jobs
        WHERE id IN (SELECT id FROM public.payload_jobs WHERE ${condition}
                      ORDER BY id LIMIT ${DELETE_BATCH} FOR UPDATE SKIP LOCKED)
          AND ${condition}`,
      [before],
    );
    total += rowCount ?? 0;
    if ((rowCount ?? 0) < DELETE_BATCH) return total;
  }
}

export async function pruneJobs(
  sql: Sql,
  settings: JobSettings,
  now = new Date(),
): Promise<{ succeeded: number; failed: number }> {
  return {
    succeeded: await deleteWhere(
      sql,
      SUCCEEDED,
      daysBefore(now, settings.keepSucceededDays),
    ),
    failed: await deleteWhere(
      sql,
      FAILED,
      daysBefore(now, settings.keepFailedDays),
    ),
  };
}

export type StuckJob = { id: number; updatedAt: string };

/** Jobs marked running and unchanged since `before`. */
export async function findStuckJobs(
  sql: Sql,
  before: Date,
): Promise<StuckJob[]> {
  const { rows } = await sql(
    `SELECT id, updated_at::text AS updated_at FROM public.payload_jobs
      WHERE processing IS TRUE AND updated_at < $1 ORDER BY id`,
    [before],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    updatedAt: String(row.updated_at),
  }));
}

/**
 * Whether job `j` has used up its returns. An attempt that ends, well or badly,
 * adds one log row and one to `total_tried`; an interruption adds neither, so
 * recovery adds the one itself and the difference counts the interruptions.
 * Payload counts delivery retries from the log rows, so this uses none up. A
 * job whose delivery is logged as succeeded is always returned: Payload then
 * finishes it without sending again.
 */
const GIVE_UP = `(
  COALESCE(j.total_tried, 0)
    - (SELECT count(*) FROM public.payload_jobs_log l WHERE l._parent_id = j.id)
    >= ${MAX_INTERRUPTIONS}
  AND NOT EXISTS (SELECT 1 FROM public.payload_jobs_log l
                   WHERE l._parent_id = j.id AND l.state = 'succeeded'))`;

/**
 * One statement counts the interruption and decides what becomes of the job.
 * It applies only to a job unchanged since it was read, and always changes
 * `updated_at`, so of several processes exactly one counts it.
 */
const RELEASE = `UPDATE public.payload_jobs AS j
    SET processing = false,
        updated_at = $3,
        total_tried = COALESCE(j.total_tried, 0) + 1,
        wait_until = CASE WHEN ${GIVE_UP} THEN NULL ELSE $4::timestamptz END,
        has_error = j.has_error IS TRUE OR ${GIVE_UP},
        error = CASE WHEN ${GIVE_UP} THEN $5::jsonb ELSE j.error END
  WHERE j.id = $1 AND j.processing IS TRUE AND j.updated_at = $2::timestamptz
  RETURNING j.input->>'eventId' AS event_id, j.error = $5::jsonb AS gave_up`;

export type FailedJob = { id: number; eventId: string | null };

export type Released = {
  /** Returned to waiting by this call. */
  returned: number;
  /** Marked failed by this call: interrupted too often. */
  failed: FailedJob[];
};

/**
 * Takes back the jobs that have not changed since they were read. `onFailed` is
 * called as soon as this call has marked a job failed.
 */
export async function releaseStuckJobs(
  sql: Sql,
  jobs: readonly StuckJob[],
  {
    now = new Date(),
    onFailed,
  }: { now?: Date; onFailed?: (job: FailedJob) => void } = {},
): Promise<Released> {
  const released: Released = { returned: 0, failed: [] };
  const reason = JSON.stringify({
    name: "JobInterrupted",
    message: `Given up: interrupted again after being returned ${MAX_INTERRUPTIONS} times.`,
    at: now.toISOString(),
  });
  for (const [position, job] of jobs.entries()) {
    const due = position
      ? new Date(now.getTime() + position * RECOVERY_SPACING_MS)
      : null;
    const { rows } = await sql(RELEASE, [
      job.id,
      job.updatedAt,
      now,
      due,
      reason,
    ]);
    const row = rows[0];
    // Another process took it, or it finished or was claimed again.
    if (!row) continue;
    if (row.gave_up === true) {
      const failed = {
        id: job.id,
        eventId: row.event_id === null ? null : String(row.event_id),
      };
      released.failed.push(failed);
      onFailed?.(failed);
    } else {
      released.returned += 1;
    }
  }
  return released;
}

export type JobCounts = {
  waiting: number;
  running: number;
  interrupted: number;
  failed: number;
  succeeded: number;
  oldestWaiting: Date | null;
  prunable: { succeeded: number; failed: number };
};

export async function countJobs(
  sql: Sql,
  settings: JobSettings,
  now = new Date(),
): Promise<JobCounts> {
  const waiting =
    "processing IS NOT TRUE AND completed_at IS NULL AND has_error IS NOT TRUE";
  const limit = recoveryLimitMs(settings.webhookTimeoutMs);
  const { rows } = await sql(
    `SELECT
       count(*) FILTER (WHERE ${waiting}) AS waiting,
       count(*) FILTER (WHERE processing IS TRUE) AS running,
       count(*) FILTER (WHERE processing IS TRUE AND updated_at < $1) AS interrupted,
       count(*) FILTER (WHERE processing IS NOT TRUE AND has_error IS TRUE) AS failed,
       count(*) FILTER (WHERE processing IS NOT TRUE AND has_error IS NOT TRUE
                          AND completed_at IS NOT NULL) AS succeeded,
       min(created_at) FILTER (WHERE ${waiting}) AS oldest_waiting,
       count(*) FILTER (WHERE ${SUCCEEDED.replace("$1", "$2")}) AS old_succeeded,
       count(*) FILTER (WHERE ${FAILED.replace("$1", "$3")}) AS old_failed
     FROM public.payload_jobs`,
    [
      new Date(now.getTime() - limit),
      daysBefore(now, settings.keepSucceededDays),
      daysBefore(now, settings.keepFailedDays),
    ],
  );
  const row = rows[0]!;
  return {
    waiting: Number(row.waiting),
    running: Number(row.running),
    interrupted: Number(row.interrupted),
    failed: Number(row.failed),
    succeeded: Number(row.succeeded),
    oldestWaiting: row.oldest_waiting as Date | null,
    prunable: {
      succeeded: Number(row.old_succeeded),
      failed: Number(row.old_failed),
    },
  };
}

async function refuseWhileHeld(payload: Payload): Promise<void> {
  if (await isHeld(payload)) throw new Error(HELD_MESSAGE);
}

export async function releaseInterrupted(
  payload: Payload,
  { limitMs }: { limitMs?: number } = {},
): Promise<Released> {
  await refuseWhileHeld(payload);
  const sql = sqlOf(payload);
  const settings = await jobSettings(payload);
  const limit = limitMs ?? recoveryLimitMs(settings.webhookTimeoutMs);
  const now = new Date();
  const stuck = await findStuckJobs(sql, new Date(now.getTime() - limit));
  return releaseStuckJobs(sql, stuck, {
    now,
    onFailed: ({ id, eventId }) =>
      payload.logger.error(
        { jobId: id, eventId },
        "Job failed: interrupted too many times",
      ),
  });
}

export async function pruneFinished(payload: Payload) {
  await refuseWhileHeld(payload);
  return pruneJobs(sqlOf(payload), await jobSettings(payload));
}

/**
 * Runs maintenance now and then on a timer. A failure is logged and tried
 * again next time; it never touches content. `limitMs` is for tests.
 */
export function startJobMaintenance(
  payload: Payload,
  {
    intervalMs = MAINTENANCE_INTERVAL_MS,
    limitMs,
  }: { intervalMs?: number; limitMs?: number } = {},
): () => void {
  let running = false;
  const pass = async () => {
    if (running) return;
    running = true;
    try {
      if (await isHeld(payload)) return;
      const { returned, failed } = await releaseInterrupted(payload, {
        limitMs,
      });
      const deleted = await pruneFinished(payload);
      const changed =
        returned + failed.length + deleted.succeeded + deleted.failed;
      if (changed > 0) {
        payload.logger.info(
          { released: returned, givenUp: failed.length, deleted },
          "Job maintenance",
        );
      }
    } catch (error) {
      payload.logger.error(
        { errorCode: (error as { code?: unknown }).code },
        "Job maintenance failed",
      );
    } finally {
      running = false;
    }
  };
  void pass();
  const timer = setInterval(() => void pass(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** Called once when the server starts, before it runs any job. */
export async function setUpJobMaintenance(payload: Payload): Promise<void> {
  try {
    await payload.kv.set(JOB_SETTINGS_KEY, ownSettings());
  } catch (error) {
    // For example before the first migration. The server must still start.
    payload.logger.error(
      { errorCode: (error as { code?: unknown }).code },
      "Could not record the job settings",
    );
  }
  if (env.CMS_JOBS_AUTORUN) startJobMaintenance(payload);
}
