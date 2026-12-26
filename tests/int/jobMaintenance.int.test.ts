import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Payload } from "payload";
import {
  findStuckJobs,
  pruneJobs,
  releaseInterrupted,
  releaseStuckJobs,
  sqlOf,
  type Sql,
  type StuckJob,
} from "@/jobs/maintenance";
import { getTestPayload } from "./helpers";

// A queue of its own: no runner takes jobs from it.
const QUEUE = "maintenance-test";
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const settings = {
  webhookTimeoutMs: 5000,
  keepSucceededDays: 30,
  keepFailedDays: 90,
};

type Row = {
  processing?: boolean;
  completed?: number;
  failed?: boolean;
  updated: number;
  waitUntil?: Date;
  tried?: number;
  eventId?: string;
  /** Attempts that ended, as Payload logs them. */
  logs?: ("failed" | "succeeded")[];
};

describe("job maintenance", () => {
  let payload: Payload;
  let sql: Sql;

  beforeAll(async () => {
    payload = await getTestPayload();
    sql = sqlOf(payload);
  });

  afterAll(async () => {
    await sql("DELETE FROM payload_jobs WHERE queue = $1", [QUEUE]);
  });

  const ago = (ms: number) => new Date(Date.now() - ms);

  /** `completed` and `updated` are ages in milliseconds. */
  const add = async (row: Row) => {
    const { rows } = await sql(
      `INSERT INTO payload_jobs
         (queue, task_slug, input, processing, completed_at, has_error,
          wait_until, total_tried, updated_at, created_at)
       VALUES ($1, 'revalidateSite', $8, $2, $3, $4, $5, $6, $7, $7)
       RETURNING id`,
      [
        QUEUE,
        row.processing ?? false,
        row.completed === undefined ? null : ago(row.completed),
        row.failed ?? false,
        row.waitUntil ?? null,
        row.tried ?? 0,
        ago(row.updated),
        JSON.stringify({ eventId: row.eventId }),
      ],
    );
    const id = Number(rows[0]!.id);
    for (const state of row.logs ?? []) await log(id, state);
    return id;
  };

  const log = (id: number, state: "failed" | "succeeded") =>
    sql(
      `INSERT INTO payload_jobs_log
         (_order, _parent_id, id, executed_at, completed_at, task_slug, task_i_d, state)
       VALUES (1, $1, gen_random_uuid()::text, now(), now(), 'revalidateSite', '1', $2)`,
      [id, state],
    );

  const left = async () => {
    const { rows } = await sql("SELECT id FROM payload_jobs WHERE queue = $1", [
      QUEUE,
    ]);
    return new Set(rows.map((row) => Number(row.id)));
  };

  const finished = (age: number) => ({ completed: age, updated: age });
  const failed = (age: number) => ({ failed: true, updated: age });

  it("keeps each finished job exactly as long as promised", async () => {
    const young = [
      await add(finished(30 * DAY - HOUR)),
      await add(failed(90 * DAY - HOUR)),
      // A failed or cancelled job is not a succeeded one.
      await add({ ...failed(31 * DAY), completed: 31 * DAY }),
      await add(failed(31 * DAY)),
    ];
    const old = [
      await add(finished(30 * DAY + HOUR)),
      await add(failed(90 * DAY + HOUR)),
    ];

    await pruneJobs(sql, settings);

    const remaining = await left();
    expect(young.filter((id) => !remaining.has(id))).toEqual([]);
    expect(old.filter((id) => remaining.has(id))).toEqual([]);
  });

  it("never deletes an unfinished job, however old", async () => {
    const age = 400 * DAY;
    const unfinished = [
      await add({ updated: age }),
      await add({ updated: age, waitUntil: new Date(Date.now() + DAY) }),
      await add({ updated: age, waitUntil: ago(DAY), tried: 2 }),
      await add({ updated: age, processing: true }),
      await add({ updated: age, processing: true, completed: age }),
      await add({ updated: age, processing: true, failed: true }),
    ];

    await pruneJobs(sql, settings);

    const remaining = await left();
    expect(unfinished.filter((id) => !remaining.has(id))).toEqual([]);
  });

  it("is harmless when two prunes run together, past one batch", async () => {
    await sql(
      `INSERT INTO payload_jobs
         (queue, task_slug, input, completed_at, updated_at, created_at)
       SELECT $1, 'revalidateSite', '{}', $2, $2, $2
         FROM generate_series(1, 1203)`,
      [QUEUE, ago(31 * DAY)],
    );
    const kept = await add(finished(DAY));
    const [first, second] = await Promise.all([
      pruneJobs(sql, settings),
      pruneJobs(sql, settings),
    ]);
    // A run that meets the other's locked rows may stop early. Once more.
    const rest = await pruneJobs(sql, settings);

    expect(first.succeeded + second.succeeded + rest.succeeded).toBe(1203);
    const { rows } = await sql(
      `SELECT count(*)::int AS old FROM payload_jobs
        WHERE queue = $1 AND completed_at < $2
          AND processing IS NOT TRUE AND has_error IS NOT TRUE`,
      [QUEUE, ago(30 * DAY)],
    );
    expect(rows[0]!.old).toBe(0);
    expect(await left()).toContain(kept);
  });

  const running = async (id: number) => {
    const { rows } = await sql(
      "SELECT processing, completed_at IS NOT NULL AS done FROM payload_jobs WHERE id = $1",
      [id],
    );
    return rows[0];
  };

  it("releases only jobs unchanged for longer than the limit", async () => {
    await sql("DELETE FROM payload_jobs WHERE queue = $1", [QUEUE]);
    const stuck = await add({ processing: true, updated: HOUR });
    const fresh = await add({ processing: true, updated: 60_000 });
    const finishing = await add({ processing: true, updated: HOUR });

    const found = await findStuckJobs(sql, ago(15 * 60_000));
    const ids = found.map((job) => job.id);
    expect(ids).toEqual(expect.arrayContaining([stuck, finishing]));
    expect(ids).not.toContain(fresh);

    // One finishes between the read and the release.
    await sql(
      "UPDATE payload_jobs SET processing = false, completed_at = now(), updated_at = now() WHERE id = $1",
      [finishing],
    );
    const mine = found.filter((job) => [stuck, finishing].includes(job.id));
    expect(await releaseStuckJobs(sql, mine)).toEqual({
      returned: 1,
      failed: [],
    });

    expect(await running(stuck)).toEqual({ processing: false, done: false });
    expect(await running(fresh)).toEqual({ processing: true, done: false });
    expect(await running(finishing)).toEqual({ processing: false, done: true });
  });

  it("leaves a job alone once it has been claimed again", async () => {
    const id = await add({ processing: true, updated: HOUR });
    const found = (await findStuckJobs(sql, ago(15 * 60_000))).filter(
      (job) => job.id === id,
    );
    await sql("UPDATE payload_jobs SET updated_at = now() WHERE id = $1", [id]);
    expect(await releaseStuckJobs(sql, found)).toEqual({
      returned: 0,
      failed: [],
    });
    expect(await running(id)).toEqual({ processing: true, done: false });
  });

  describe("repeated interruptions", () => {
    const clear = () =>
      sql("DELETE FROM payload_jobs WHERE queue = $1", [QUEUE]);

    /** A job whose runner stopped an hour ago. */
    const interrupted = (row: Partial<Row> = {}) =>
      add({ ...row, processing: true, updated: HOUR });

    const interrupt = (id: number) =>
      sql(
        "UPDATE payload_jobs SET processing = true, updated_at = $2 WHERE id = $1",
        [id, ago(HOUR)],
      );

    const read = async (...ids: number[]): Promise<StuckJob[]> =>
      (await findStuckJobs(sql, ago(15 * 60_000))).filter((job) =>
        ids.includes(job.id),
      );

    const state = async (id: number) => {
      const { rows } = await sql(
        `SELECT processing, has_error AS failed, total_tried::int AS tried,
                wait_until AS due, error->>'name' AS error
           FROM payload_jobs WHERE id = $1`,
        [id],
      );
      return rows[0]!;
    };

    const RETURNED = { returned: 1, failed: [] };

    it("returns a job five times, then marks it failed and keeps it", async () => {
      await clear();
      const id = await interrupted({ eventId: "event-limit" });

      for (let time = 1; time <= 5; time += 1) {
        expect(await releaseStuckJobs(sql, await read(id))).toEqual(RETURNED);
        expect(await state(id)).toEqual({
          processing: false,
          failed: false,
          tried: time,
          due: null,
          error: null,
        });
        await interrupt(id);
      }
      expect(await releaseStuckJobs(sql, await read(id))).toEqual({
        returned: 0,
        failed: [{ id, eventId: "event-limit" }],
      });
      expect(await state(id)).toEqual({
        processing: false,
        failed: true,
        tried: 6,
        due: null,
        error: "JobInterrupted",
      });

      await pruneJobs(sql, settings);
      expect(await left()).toContain(id);
      expect(await read(id)).toEqual([]);
    });

    it("does not count an attempt that ended as an interruption", async () => {
      await clear();
      const logs = ["failed", "failed", "failed"] as const;
      // Three failed attempts in each, and then 0, 4 and 5 interruptions.
      const none = await interrupted({ logs: [...logs], tried: 3 });
      const four = await interrupted({ logs: [...logs], tried: 7 });
      const five = await interrupted({ logs: [...logs], tried: 8 });

      const result = await releaseStuckJobs(sql, await read(none, four, five));

      expect(result.returned).toBe(2);
      expect(result.failed.map((job) => job.id)).toEqual([five]);
      expect(await state(none)).toMatchObject({ failed: false, tried: 4 });
      expect(await state(four)).toMatchObject({ failed: false, tried: 8 });
      expect(await state(five)).toMatchObject({ failed: true, tried: 9 });
    });

    it("always returns a job whose delivery is logged as succeeded", async () => {
      await clear();
      const id = await interrupted({
        logs: ["failed", "succeeded"],
        tried: 20,
      });

      expect(await releaseStuckJobs(sql, await read(id))).toEqual(RETURNED);
      expect(await state(id)).toMatchObject({ failed: false, tried: 21 });
    });

    it("makes jobs returned together due 15 seconds apart", async () => {
      await clear();
      const ids = [
        await interrupted(),
        await interrupted(),
        await interrupted(),
      ];
      const now = new Date();

      await releaseStuckJobs(sql, await read(...ids), { now });

      const due = [];
      for (const id of ids) due.push((await state(id)).due);
      expect(due).toEqual([
        null,
        new Date(now.getTime() + 15_000),
        new Date(now.getTime() + 30_000),
      ]);
    });

    it("decides from the row as it is, not from what was read", async () => {
      await clear();
      const counted = await interrupted();
      const delivered = await interrupted({ tried: 5 });
      const found = await read(counted, delivered);
      // Both change after the read, without a new `updated_at`.
      await sql("UPDATE payload_jobs SET total_tried = 3 WHERE id = $1", [
        counted,
      ]);
      await log(delivered, "succeeded");

      expect(await releaseStuckJobs(sql, found)).toEqual({
        returned: 2,
        failed: [],
      });
      expect(await state(counted)).toMatchObject({ tried: 4 });
      expect(await state(delivered)).toMatchObject({ failed: false });
    });

    /** Twelve recoveries that all read the job before any of them writes. */
    const race = async (id: number) => {
      const reads = [];
      for (let index = 0; index < 12; index += 1) reads.push(await read(id));
      expect(reads.every((jobs) => jobs.length === 1)).toBe(true);
      const reported: number[] = [];
      const results = await Promise.all(
        reads.map((jobs) =>
          releaseStuckJobs(sql, jobs, {
            onFailed: (job) => reported.push(job.id),
          }),
        ),
      );
      return {
        returned: results.reduce((sum, result) => sum + result.returned, 0),
        failed: results.flatMap((result) => result.failed).length,
        reported: reported.length,
      };
    };

    it("counts one interruption once under concurrent recovery", async () => {
      await clear();
      for (let round = 1; round <= 3; round += 1) {
        const id = await interrupted({ tried: round });

        expect(await race(id)).toEqual({
          returned: 1,
          failed: 0,
          reported: 0,
        });
        expect(await state(id)).toMatchObject({
          processing: false,
          failed: false,
          tried: round + 1,
        });
      }
    });

    it("gives a job up once under concurrent recovery", async () => {
      await clear();
      for (let round = 1; round <= 3; round += 1) {
        const id = await interrupted({ tried: 5 });

        expect(await race(id)).toEqual({
          returned: 0,
          failed: 1,
          reported: 1,
        });
        expect(await state(id)).toMatchObject({ failed: true, tried: 6 });
      }
    });

    it("logs a given-up job once, with every recovery waiting on it", async () => {
      await clear();
      const id = await interrupted({ tried: 5, eventId: "event-once" });
      const { pool } = payload.db as unknown as {
        pool: {
          connect: () => Promise<{ query: Sql; release: () => void }>;
        };
      };
      const errors = vi.spyOn(payload.logger, "error");
      const holder = await pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(
          "SELECT id FROM payload_jobs WHERE id = $1 FOR UPDATE",
          [id],
        );
        const recoveries = Array.from({ length: 6 }, () =>
          releaseInterrupted(payload),
        );
        // All have read the job and now wait to change it.
        await vi.waitFor(
          async () => {
            const { rows } = await sql(
              `SELECT count(*)::int AS waiting FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'
                  AND query LIKE 'UPDATE public.payload_jobs AS j%'`,
            );
            expect(rows[0]!.waiting).toBe(6);
          },
          { timeout: 10_000, interval: 50 },
        );
        await holder.query("COMMIT");
        const results = await Promise.all(recoveries);

        expect(results.flatMap((result) => result.failed)).toEqual([
          { id, eventId: "event-once" },
        ]);
        expect(await state(id)).toMatchObject({ failed: true, tried: 6 });
        expect(
          errors.mock.calls.filter(
            ([entry]) => (entry as { jobId?: number }).jobId === id,
          ),
        ).toEqual([
          [
            { jobId: id, eventId: "event-once" },
            "Job failed: interrupted too many times",
          ],
        ]);
      } finally {
        await holder.query("ROLLBACK").catch(() => {});
        holder.release();
        errors.mockRestore();
      }
    });
  });
});
