/**
 * Looks after the job queue.
 *
 *   pnpm ops:jobs                 counts, changing nothing
 *   pnpm ops:jobs prune           deletes finished jobs past their keeping time
 *   pnpm ops:jobs release-stuck   returns interrupted jobs to waiting, or
 *                                 fails those interrupted too often
 *   pnpm ops:jobs release         what a restore has put on hold
 *   pnpm ops:jobs release send    ends the hold and delivers the waiting jobs
 *   pnpm ops:jobs release discard ends the hold and cancels the backup's jobs
 *
 * Ending a hold needs the installation's CMS_INSTANCE_ID typed, or given on
 * standard input. While held, prune and release-stuck are refused.
 *
 * Arguments are plain words because `payload run` drops `--flags`. It also
 * ends with exit code 0, so every failure here exits itself.
 */
import { getPayload } from "payload";
import { env } from "../env";
import {
  countJobs,
  jobSettings,
  MAX_INTERRUPTIONS,
  pruneFinished,
  recoveryLimitMs,
  releaseInterrupted,
  sqlOf,
} from "../jobs/maintenance";
import {
  describeHeld,
  isHeld,
  releaseHold,
  type HoldPool,
} from "../lib/outboundHold";
import config from "../payload.config";
import { askLine } from "./lib/prompt";

const USAGE =
  "Usage: pnpm ops:jobs [plan|prune|release-stuck|release [send|discard]]";
const COMMANDS = ["plan", "prune", "release-stuck", "release"];

function log(message: string): void {
  console.log(`[jobs] ${message}`);
}

function fail(message: string): never {
  log(message);
  process.exit(1);
}

async function release(pool: HoldPool, choice: string | undefined) {
  const held = await describeHeld(pool);
  if (!held) {
    log("Nothing is on hold.");
    return;
  }
  log(`On hold since ${held.since ?? "an unknown time"}.`);
  log(
    `From the backup: ${held.waiting} waiting, ${held.running} marked running.`,
  );
  log(`Queued since the hold: ${held.queuedSince}. These are always sent.`);
  log(`Finished, failed or cancelled: ${held.finished}. Never run again.`);
  for (const target of held.targets) {
    const where = target.origin ?? "no address";
    const state = target.active ? "" : " (inactive, nothing is sent)";
    log(`${target.jobs} to site ${target.site ?? "?"}: ${where}${state}`);
  }
  if (choice !== "send" && choice !== "discard") {
    log("Choose `release send` or `release discard`. Nothing was changed.");
    return;
  }

  const typed = await askLine(
    "Type this installation's CMS_INSTANCE_ID to confirm: ",
  );
  if (typed.trim() !== env.CMS_INSTANCE_ID) {
    fail("Not confirmed. Nothing was changed.");
  }
  const done = await releaseHold(pool, choice);
  if (!done) fail("The hold had already ended. Nothing was changed.");
  log(
    `Hold ended. Returned ${done.returned} running job(s) to waiting, discarded ${done.discarded}.`,
  );
}

const [command = "plan", choice, ...extra] = process.argv.slice(2);
const validChoice =
  choice === undefined ||
  (command === "release" && (choice === "send" || choice === "discard"));
if (!COMMANDS.includes(command) || !validChoice || extra.length) fail(USAGE);

try {
  const payload = await getPayload({ config, disableOnInit: true });
  if (command === "release") {
    const { pool } = payload.db as unknown as { pool: HoldPool };
    await release(pool, choice);
  } else if (command === "prune") {
    const deleted = await pruneFinished(payload);
    log(
      `Deleted ${deleted.succeeded} succeeded and ${deleted.failed} failed or cancelled job(s).`,
    );
  } else if (command === "release-stuck") {
    const { returned, failed } = await releaseInterrupted(payload);
    log(`Returned ${returned} interrupted job(s) to waiting.`);
    log(
      `Marked ${failed.length} job(s) failed, interrupted again after ${MAX_INTERRUPTIONS} returns.`,
    );
  } else {
    if (await isHeld(payload)) {
      log("Outbound delivery is on hold. See `pnpm ops:jobs release`.");
    }
    const settings = await jobSettings(payload);
    const counts = await countJobs(sqlOf(payload), settings);
    const minutes = Math.ceil(
      recoveryLimitMs(settings.webhookTimeoutMs) / 60_000,
    );
    log(
      `waiting ${counts.waiting}, running ${counts.running}, failed or cancelled ${counts.failed}, succeeded ${counts.succeeded}`,
    );
    log(
      `oldest waiting since ${counts.oldestWaiting?.toISOString() ?? "nothing is waiting"}`,
    );
    log(
      `interrupted (running for over ${minutes} minutes) ${counts.interrupted}`,
    );
    log(
      `past keeping time: ${counts.prunable.succeeded} succeeded (${settings.keepSucceededDays} days), ${counts.prunable.failed} failed or cancelled (${settings.keepFailedDays} days)`,
    );
  }
} catch (error) {
  fail(error instanceof Error ? error.message : "Unknown error.");
}
