/**
 * Looks after the job queue.
 *
 *   pnpm ops:jobs                 counts, changing nothing
 *   pnpm ops:jobs prune           deletes finished jobs past their keeping time
 *   pnpm ops:jobs release-stuck   returns interrupted jobs to waiting
 *
 * Arguments are plain words because `payload run` drops `--flags`. It also
 * ends with exit code 0, so every failure here exits itself.
 */
import { getPayload } from "payload";
import {
  countJobs,
  jobSettings,
  pruneFinished,
  recoveryLimitMs,
  releaseInterrupted,
  sqlOf,
} from "../jobs/maintenance";
import config from "../payload.config";

const COMMANDS = ["plan", "prune", "release-stuck"];

function log(message: string): void {
  console.log(`[jobs] ${message}`);
}

function fail(message: string): never {
  log(message);
  process.exit(1);
}

const [command = "plan", ...extra] = process.argv.slice(2);
if (!COMMANDS.includes(command) || extra.length) {
  fail(`Usage: pnpm ops:jobs [${COMMANDS.join("|")}]`);
}

try {
  const payload = await getPayload({ config, disableOnInit: true });
  if (command === "prune") {
    const deleted = await pruneFinished(payload);
    log(
      `Deleted ${deleted.succeeded} succeeded and ${deleted.failed} failed or cancelled job(s).`,
    );
  } else if (command === "release-stuck") {
    log(
      `Returned ${await releaseInterrupted(payload)} interrupted job(s) to waiting.`,
    );
  } else {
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
