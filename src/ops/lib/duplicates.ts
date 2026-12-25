/**
 * Finds values that two documents of one site both hold. Used by the preflight
 * and by the migration that makes them unique, so it only relies on columns of
 * the initial schema. Nothing here changes data.
 */

export type Query = (text: string) => Promise<Record<string, unknown>[]>;

export type Duplicate = {
  collection: string;
  site: number;
  locale: string | null;
  value: string;
  documents: { id: number; live: boolean }[];
};

/**
 * A document holds a slug when it is live with it, or has it in its latest
 * version. The main row of an unpublished draft is not looked at: Payload does
 * not update it on draft saves.
 */
function slugQuery(table: string): string {
  return `
    WITH held AS (
      SELECT p.id, p.site_id AS site, l._locale::text AS locale, l.slug, true AS live
        FROM public.${table} p
        JOIN public.${table}_localized l ON l._parent_id = p.id
       WHERE p._status = 'published'
      UNION ALL
      SELECT v.parent_id, v.version_site_id, l._locale::text, l.version_slug, false
        FROM public._${table}_v v
        JOIN public._${table}_v_localized l ON l._parent_id = v.id
       WHERE v.latest AND v.parent_id IS NOT NULL
    ),
    per_document AS (
      SELECT site, locale, slug, id, bool_or(live) AS live
        FROM held
       WHERE site IS NOT NULL AND slug <> ''
       GROUP BY site, locale, slug, id
    )
    SELECT site, locale, slug AS value,
           json_agg(json_build_object('id', id, 'live', live) ORDER BY id) AS documents
      FROM per_document
     GROUP BY site, locale, slug
    HAVING count(*) > 1
     ORDER BY site, locale, slug`;
}

const REDIRECT_QUERY = `
  SELECT site_id AS site, NULL AS locale, "from" AS value,
         json_agg(json_build_object('id', id, 'live', true) ORDER BY id) AS documents
    FROM public.redirects
   WHERE site_id IS NOT NULL
   GROUP BY site_id, "from"
  HAVING count(*) > 1
   ORDER BY site_id, "from"`;

export async function findDuplicates(
  query: Query,
  slugTables: readonly string[],
): Promise<Duplicate[]> {
  const found: Duplicate[] = [];
  const sources = [
    ...slugTables.map((table) => ({
      collection: table,
      text: slugQuery(table),
    })),
    { collection: "redirects", text: REDIRECT_QUERY },
  ];
  for (const { collection, text } of sources) {
    for (const row of await query(text)) {
      found.push({
        collection,
        site: Number(row.site),
        locale: row.locale === null ? null : String(row.locale),
        value: String(row.value),
        documents: row.documents as Duplicate["documents"],
      });
    }
  }
  return found;
}

export function formatDuplicate(duplicate: Duplicate): string {
  const { collection, site, locale, value, documents } = duplicate;
  if (collection === "redirects") {
    const ids = documents.map((document) => document.id).join(", ");
    return `redirects: site ${site} has several redirects from ${JSON.stringify(value)} (IDs ${ids})`;
  }
  const ids = documents
    .map((document) => `${document.id} ${document.live ? "live" : "draft"}`)
    .join(", ");
  return `${collection}: site ${site}, language ${locale}, slug ${JSON.stringify(value)} is used by IDs ${ids}`;
}
