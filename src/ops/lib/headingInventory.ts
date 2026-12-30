/**
 * Lists page and post bodies holding a heading of a level the editor does not
 * offer: published, latest draft and earlier versions, which can be restored.
 * Like the other checks it only reads, and relies on the initial schema.
 */
import type { Query } from "./duplicates";

/** The published rows and every version of every document. */
const headingQuery = (table: string): string => `
  WITH bodies AS (
    SELECT p.site_id AS site, p.id AS id, l._locale::text AS locale,
           'published' AS state, NULL::int AS version, l.content AS body
      FROM public.${table} p
      JOIN public.${table}_localized l ON l._parent_id = p.id
     WHERE p._status = 'published'
    UNION ALL
    SELECT v.version_site_id, v.parent_id, l._locale::text,
           CASE WHEN v.latest THEN 'latest version' ELSE 'earlier version' END,
           v.id, l.version_content
      FROM public._${table}_v v
      JOIN public._${table}_v_localized l ON l._parent_id = v.id
     WHERE v.parent_id IS NOT NULL
  )
  SELECT site, id, locale, state, version, heading ->> 'tag' AS tag
    FROM bodies,
         jsonb_path_query(body, 'strict $.** ? (@.type == "heading")') AS heading
   WHERE COALESCE(heading ->> 'tag', '') NOT IN ('h2', 'h3')
   ORDER BY site, id, locale, state DESC, version, tag`;

/** `en published: h1; en earlier version 4, 7: h4`. */
function describe(rows: Record<string, unknown>[]): string {
  // First the headings of each stored body.
  const bodies = new Map<
    string,
    { where: string; version: unknown; tags: Set<string> }
  >();
  for (const { locale, state, version, tag } of rows) {
    const where = `${String(locale)} ${String(state)}`;
    const key = `${where} ${String(version)}`;
    const body = bodies.get(key) ?? { where, version, tags: new Set<string>() };
    body.tags.add(String(tag ?? "no level"));
    bodies.set(key, body);
  }
  // Then the earlier versions that hold the same ones, named together.
  const lines = new Map<
    string,
    { where: string; tags: string; versions: unknown[] }
  >();
  for (const { where, version, tags } of bodies.values()) {
    const held = [...tags].join(" and ");
    const key = `${where} ${held}`;
    const line = lines.get(key) ?? { where, tags: held, versions: [] };
    if (where.endsWith("earlier version")) line.versions.push(version);
    lines.set(key, line);
  }
  return [...lines.values()]
    .map(
      ({ where, tags, versions }) =>
        `${where}${versions.length > 0 ? ` ${versions.join(", ")}` : ""}: ${tags}`,
    )
    .join("; ");
}

export async function headingInventory(
  query: Query,
  tables: readonly string[],
): Promise<string[]> {
  const found: string[] = [];
  for (const table of tables) {
    const documents = new Map<number, Record<string, unknown>[]>();
    for (const row of await query(headingQuery(table))) {
      const id = Number(row.id);
      documents.set(id, [...(documents.get(id) ?? []), row]);
    }
    for (const [id, rows] of documents) {
      found.push(
        `${table}: site ${Number(rows[0]!.site)}, ID ${id} has headings other than level 2 and 3: ${describe(rows)}. Saving keeps them; change each to level 2 or 3.`,
      );
    }
  }
  return found;
}
