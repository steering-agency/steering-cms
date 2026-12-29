/**
 * Lists stored slugs that the editorial rules would not allow today, so that a
 * person can settle them before they are in an editor's way. Like the
 * duplicate check it only reads, and relies on columns of the initial schema.
 */
import { SLUG_MAX_LENGTH, SLUG_PATTERN } from "../../lib/slugShape";
import type { Query } from "./duplicates";

type Held = {
  site: number;
  id: number;
  locale: string;
  slug: string;
  live: boolean;
};

/** The published rows and the latest version of every document. */
const heldQuery = (table: string): string => `
  SELECT p.site_id AS site, p.id AS id, l._locale::text AS locale, l.slug, true AS live
    FROM public.${table} p
    JOIN public.${table}_localized l ON l._parent_id = p.id
   WHERE p._status = 'published' AND p.site_id IS NOT NULL AND l.slug <> ''
  UNION ALL
  SELECT v.version_site_id, v.parent_id, l._locale::text, l.version_slug, false
    FROM public._${table}_v v
    JOIN public._${table}_v_localized l ON l._parent_id = v.id
   WHERE v.latest AND v.parent_id IS NOT NULL
     AND v.version_site_id IS NOT NULL AND l.version_slug <> ''
   ORDER BY site, id, locale`;

const stateOf = (held: Held) => (held.live ? "live" : "draft");

const describe = (rows: Held[]): string =>
  [
    ...new Set(
      rows.map(
        (row) => `${row.locale} ${stateOf(row)} ${JSON.stringify(row.slug)}`,
      ),
    ),
  ].join(", ");

function byKey(rows: Held[], key: (row: Held) => string): Held[][] {
  const groups = new Map<string, Held[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return [...groups.values()];
}

export async function slugInventory(
  query: Query,
  tables: readonly string[],
): Promise<string[]> {
  const found: string[] = [];
  for (const table of tables) {
    const rows = (await query(heldQuery(table))).map((row) => ({
      site: Number(row.site),
      id: Number(row.id),
      locale: String(row.locale),
      slug: String(row.slug),
      live: Boolean(row.live),
    }));

    for (const document of byKey(rows, (row) => String(row.id))) {
      const { site, id } = document[0]!;
      const where = `${table}: site ${site}, ID ${id}`;
      if (new Set(document.map((row) => row.slug)).size > 1) {
        found.push(
          `${where} has more than one address: ${describe(document)}. It keeps them until one slug is set for every language.`,
        );
      }
      const long = document.filter((row) => row.slug.length > SLUG_MAX_LENGTH);
      if (long.length > 0) {
        found.push(
          `${where} has a slug over ${SLUG_MAX_LENGTH} characters: ${describe(long)}.`,
        );
      }
      const malformed = document.filter((row) => !SLUG_PATTERN.test(row.slug));
      if (malformed.length > 0) {
        found.push(
          `${where} has a slug that is not lowercase Latin letters, digits and hyphens: ${describe(malformed)}.`,
        );
      }
    }

    // Two documents of a site, in different languages: allowed until now, but
    // one slug for every language would give both the same address. The same
    // language is the duplicate check's business.
    for (const holders of byKey(rows, (row) => `${row.site}/${row.slug}`)) {
      if (new Set(holders.map((row) => row.id)).size < 2) continue;
      if (new Set(holders.map((row) => row.locale)).size < 2) continue;
      const { site, slug } = holders[0]!;
      const documents = byKey(holders, (row) => String(row.id))
        .map(
          (held) =>
            `${held[0]!.id} (${[...new Set(held.map((row) => row.locale))].join(" and ")})`,
        )
        .join(", ");
      found.push(
        `${table}: site ${site}, slug ${JSON.stringify(slug)} is used by different documents: IDs ${documents}. Give one of them another slug.`,
      );
    }
  }
  return found;
}
