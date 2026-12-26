/**
 * Keeps the job table small and frees jobs whose process stopped part way.
 *
 * - A running, waiting, scheduled or retrying job is never deleted.
 * - A succeeded job is deleted some days after it finished, a failed or
 *   cancelled one some days after its last change (30 and 90 by default).
 * - A job still marked running after the recovery limit is returned to
 *   waiting. It is delivered again with the same event ID.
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

/** Returns to waiting only the jobs that have not changed since they were read. */
export async function releaseStuckJobs(
  sql: Sql,
  jobs: readonly StuckJob[],
  now = new Date(),
): Promise<number> {
  let released = 0;
  for (const job of jobs) {
    const { rowCount } = await sql(
      `UPDATE public.payload_jobs SET processing = false, updated_at = $3
        WHERE id = $1 AND processing IS TRUE AND updated_at = $2::timestamptz`,
      [job.id, job.updatedAt, now],
    );
    released += rowCount ?? 0;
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
): Promise<number> {
  await refuseWhileHeld(payload);
  const sql = sqlOf(payload);
  const settings = await jobSettings(payload);
  const limit = limitMs ?? recoveryLimitMs(settings.webhookTimeoutMs);
  const now = new Date();
  const stuck = await findStuckJobs(sql, new Date(now.getTime() - limit));
  return releaseStuckJobs(sql, stuck, now);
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
      const released = await releaseInterrupted(payload, { limitMs });
      const deleted = await pruneFinished(payload);
      if (released + deleted.succeeded + deleted.failed > 0) {
        payload.logger.info({ released, deleted }, "Job maintenance");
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
