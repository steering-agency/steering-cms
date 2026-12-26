/**
 * Creates or recovers an administrator from the server.
 *
 *   pnpm ops:admin bootstrap <email>   the first super-admin of an empty install
 *   pnpm ops:admin recover <email>     a new password for that super-admin, or a
 *                                      new super-admin when none is active
 *
 * The password is asked for, or read from standard input. It is never an
 * argument or an environment variable, and it is never printed. An existing
 * editor or site administrator is never promoted.
 *
 * `payload run` ends with exit code 0, so every failure here exits itself.
 */
import { getPayload, readMigrationFiles } from "payload";
import {
  ADMIN_SCRIPT_CONTEXT,
  FROM_ADMIN_SCRIPT,
} from "../hooks/firstUserIsSuperAdmin";
import config from "../payload.config";
import { acquireMigrationLock, type SqlPool } from "./lib/lock";
import { askNewPassword } from "./lib/prompt";
import { preflight } from "./preflight";

const MIN_PASSWORD_LENGTH = 14;
const USAGE = "Usage: pnpm ops:admin <bootstrap|recover> <email>";

/** What the current users allow this command to do. */
type Step =
  | { action: "create" }
  | { action: "reset"; id: number }
  | { action: "none"; message: string }
  | { action: "refuse"; message: string };

function log(message: string): void {
  console.log(`[admin] ${message}`);
}

function fail(message: string): never {
  log(message);
  process.exit(1);
}

/** Errors are reported by message only, never with the data that caused them. */
function describe(error: unknown): string {
  const details = (error as { data?: { errors?: { message?: unknown }[] } })
    ?.data?.errors;
  const reasons = details?.map((entry) => String(entry.message)).join(" ");
  const message = error instanceof Error ? error.message : "Unknown error.";
  return reasons ? `${message} ${reasons}` : message;
}

const [mode, rawEmail, ...extra] = process.argv.slice(2);
if ((mode !== "bootstrap" && mode !== "recover") || !rawEmail || extra.length) {
  fail(USAGE);
}
const email = rawEmail.trim().toLowerCase();

try {
  const payload = await getPayload({ config, disableOnInit: true });
  const { pool } = payload.db as unknown as { pool: SqlPool };

  const names = (await readMigrationFiles({ payload })).map(({ name }) => name);
  const client = await pool.connect();
  const { pending } = await preflight(
    async (text) => (await client.query(text)).rows,
    names,
  );
  client.release();
  if (pending.length > 0) fail("Run `pnpm migrate` first.");

  const plan = async (): Promise<Step> => {
    const found = await payload.find({
      collection: "users",
      where: { email: { equals: email } },
      overrideAccess: true,
      depth: 0,
      limit: 1,
    });
    const user = found.docs[0];
    const superAdmin = user?.role === "super-admin";

    if (mode === "bootstrap") {
      const { totalDocs } = await payload.count({
        collection: "users",
        overrideAccess: true,
      });
      if (totalDocs === 0) return { action: "create" };
      if (superAdmin && user.active !== false) {
        return {
          action: "none",
          message: "Nothing to change: that super-admin already exists.",
        };
      }
      return {
        action: "refuse",
        message:
          "Refused: users already exist. Use `recover` to get back into a super-admin account.",
      };
    }

    if (superAdmin) return { action: "reset", id: user.id };
    if (!user) {
      const { totalDocs } = await payload.count({
        collection: "users",
        where: {
          and: [
            { role: { equals: "super-admin" } },
            { active: { not_equals: false } },
          ],
        },
        overrideAccess: true,
      });
      if (totalDocs === 0) return { action: "create" };
    }
    return {
      action: "refuse",
      message:
        "Refused: recover resets a super-admin, or creates one when no super-admin is active. It never promotes another user.",
    };
  };

  const settle = (step: Step) => {
    if (step.action === "refuse") fail(step.message);
    if (step.action === "none") {
      log(step.message);
      process.exit(0);
    }
    return step;
  };

  // Asked before the lock is taken, so a person typing holds nothing up.
  settle(await plan());
  const password = await askNewPassword();
  if (password.length < MIN_PASSWORD_LENGTH) {
    fail(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const lock = await acquireMigrationLock(pool, {
    timeoutMs: 60_000,
    onLost: () => fail("Lost the database connection. Stopping."),
    log,
  });
  // Another run may have changed the users while this one waited.
  const step = settle(await plan());
  if (step.action === "create") {
    await payload.create({
      collection: "users",
      data: { email, password, role: "super-admin", active: true },
      context: { [ADMIN_SCRIPT_CONTEXT]: FROM_ADMIN_SCRIPT },
      overrideAccess: true,
    });
    log("Created the super-admin.");
  } else {
    await payload.update({
      collection: "users",
      id: step.id,
      data: {
        password,
        active: true,
        loginAttempts: 0,
        lockUntil: null,
        sessions: [],
        resetPasswordToken: null,
        resetPasswordExpiration: null,
      },
      overrideAccess: true,
    });
    log(
      "Password replaced, lockout cleared, account active, earlier sessions ended.",
    );
  }
  await lock.release();
} catch (error) {
  fail(describe(error));
}
