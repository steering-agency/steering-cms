import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import {
  findStuckJobs,
  pruneJobs,
  releaseStuckJobs,
  sqlOf,
  type Sql,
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
       VALUES ($1, 'revalidateSite', '{}', $2, $3, $4, $5, $6, $7, $7)
       RETURNING id`,
      [
        QUEUE,
        row.processing ?? false,
        row.completed === undefined ? null : ago(row.completed),
        row.failed ?? false,
        row.waitUntil ?? null,
        row.tried ?? 0,
        ago(row.updated),
      ],
    );
    return Number(rows[0]!.id);
  };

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
    expect(await releaseStuckJobs(sql, mine)).toBe(1);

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
    expect(await releaseStuckJobs(sql, found)).toBe(0);
    expect(await running(id)).toEqual({ processing: true, done: false });
  });
});
