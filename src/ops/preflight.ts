/**
 * Read-only checks made before migrating, and by `pnpm ops:preflight`.
 * `problems` stop a migration. `warnings` are for the operator.
 */
import { CONTENT_MODEL_MIGRATION } from "@/content/legacyEnglish";
import { findDuplicates, formatDuplicate, type Query } from "./lib/duplicates";
import { navigationBackfillProblems } from "./lib/navigationBackfill";
import { headingInventory } from "./lib/headingInventory";
import { slugInventory } from "./lib/slugInventory";

export type { Query };

export type Preflight = {
  problems: string[];
  warnings: string[];
  pending: string[];
};

const MIN_SERVER_VERSION = 160_000;
const SLUG_TABLES = ["pages", "posts", "projects"] as const;
/** The tables whose bodies have the restricted editor. */
const BODY_TABLES = ["pages", "posts"] as const;

async function checkLiveSlugKeys(query: Query): Promise<string[]> {
  const warnings: string[] = [];
  const triggers = await query(
    `SELECT c.relname AS table_name
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_proc f ON f.oid = t.tgfoid
      WHERE f.proname = 'set_live_slug_key' AND t.tgenabled <> 'D'`,
  );
  const covered = new Set(triggers.map((row) => String(row.table_name)));
  for (const table of SLUG_TABLES) {
    if (!covered.has(`${table}_localized`)) {
      warnings.push(
        `The live slug trigger of ${table} is missing or disabled. Restore it from the migration that created it.`,
      );
    }
    const [drift] = await query(
      `SELECT count(*)::int AS rows
         FROM public.${table}_localized l
         JOIN public.${table} p ON p.id = l._parent_id
        WHERE l.slug_key IS DISTINCT FROM
              CASE WHEN p._status = 'published' THEN p.site_id || ':' || NULLIF(l.slug, '') END`,
    );
    if (Number(drift?.rows) > 0) {
      warnings.push(
        `${table}: ${Number(drift?.rows)} row(s) have an outdated live slug key, usually after direct SQL. Recompute with: UPDATE ${table}_localized SET slug = slug;`,
      );
    }
  }
  return warnings;
}

export async function preflight(
  query: Query,
  imageMigrations: readonly string[],
): Promise<Preflight> {
  const problems: string[] = [];
  const warnings: string[] = [];

  const [server] = await query(
    "SELECT current_setting('server_version_num')::int AS version",
  );
  if (Number(server?.version) < MIN_SERVER_VERSION) {
    problems.push("Postgres 16 or newer is required.");
    return { problems, warnings, pending: [] };
  }

  const [schema] = await query(
    `SELECT to_regclass('public.payload_migrations') IS NOT NULL AS history,
            to_regclass('public.pages_localized') IS NOT NULL AS content,
            EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'pages_localized'
                       AND column_name = 'slug_key') AS keyed`,
  );

  const history = schema?.history
    ? await query("SELECT name, batch FROM public.payload_migrations")
    : [];
  if (history.some((row) => Number(row.batch) === -1)) {
    problems.push(
      "This database was changed by development mode (schema push). Migrating it needs a person to decide what to keep.",
    );
  }
  const applied = history
    .filter((row) => Number(row.batch) !== -1)
    .map((row) => String(row.name));
  const pending = imageMigrations.filter((name) => !applied.includes(name));
  const unknown = applied.filter((name) => !imageMigrations.includes(name));
  if (pending.length > 0 && unknown.length > 0) {
    problems.push(
      `Migration history has diverged. Not applied here: ${pending.join(", ")}. Applied but unknown to this version: ${unknown.join(", ")}.`,
    );
  } else if (unknown.length > 0) {
    warnings.push(
      `The database has newer migrations than this version: ${unknown.join(", ")}.`,
    );
  }

  if (schema?.content) {
    const duplicates = (await findDuplicates(query, SLUG_TABLES)).map(
      formatDuplicate,
    );
    // Before uniqueness exists, a pending migration would fail on them.
    if (!schema.keyed && pending.length > 0) problems.push(...duplicates);
    else warnings.push(...duplicates);
    warnings.push(...(await slugInventory(query, SLUG_TABLES)));
    warnings.push(...(await headingInventory(query, BODY_TABLES)));
  }
  if (schema?.keyed) warnings.push(...(await checkLiveSlugKeys(query)));
  if (schema?.keyed && pending.includes(CONTENT_MODEL_MIGRATION)) {
    problems.push(...(await navigationBackfillProblems(query)));
  }

  return { problems, warnings, pending };
}
