import { externalAddress } from "@/fields/contentLink";
import type { Query } from "./duplicates";

export async function navigationBackfillProblems(
  query: Query,
): Promise<string[]> {
  const records = await query(`
    SELECT n.id, n.site_id, s.default_locale,
      (SELECT count(*) FROM navigation sibling WHERE sibling.site_id = n.site_id) AS siblings,
      (SELECT count(*) FROM navigation_items i WHERE i._parent_id = n.id) AS items,
      (SELECT count(*) FROM navigation_items_children c
        JOIN navigation_items i ON i.id = c._parent_id WHERE i._parent_id = n.id) AS children
    FROM navigation n LEFT JOIN sites s ON s.id = n.site_id ORDER BY n.id
  `);
  const links = await query(`
    SELECT i._parent_id AS menu, i.id, i.type, i.url, l.label,
      EXISTS (
        SELECT 1 FROM navigation_rels r
          LEFT JOIN pages p ON p.id = r.pages_id
          LEFT JOIN posts b ON b.id = r.posts_id
          LEFT JOIN projects j ON j.id = r.projects_id
        WHERE r.parent_id = n.id
          AND r.path = concat('items.', i._order - 1, '.reference')
          AND coalesce(p.site_id, b.site_id, j.site_id) = n.site_id
      ) AS internal_target
    FROM navigation_items i
      JOIN navigation n ON n.id = i._parent_id
      LEFT JOIN navigation_items_localized l ON l._parent_id = i.id AND l._locale = 'en'
    ORDER BY n.id, i._order
  `);
  const problems: string[] = [];
  for (const record of records) {
    const reason: string[] = [];
    if (record.default_locale !== "en")
      reason.push("the record requires a valid English-default site");
    if (Number(record.siblings) > 1)
      reason.push("the site has multiple navigation records");
    if (Number(record.items) < 1)
      reason.push("items requires at least one visible link");
    if (Number(record.items) > 8) reason.push("items exceeds eight links");
    if (Number(record.children) > 0)
      reason.push("items.children exceeds one menu level");
    for (const link of links.filter(({ menu }) => menu === record.id)) {
      if (
        typeof link.label !== "string" ||
        !link.label.trim() ||
        link.label.length > 80
      ) {
        reason.push(
          `items[${link.id}].label requires an English label of at most 80 characters`,
        );
      }
      if (
        link.type === "external"
          ? !externalAddress(link.url)
          : link.type !== "internal" || link.internal_target !== true
      ) {
        reason.push(
          `items[${link.id}] requires a valid same-site target or external address`,
        );
      }
    }
    if (reason.length) {
      problems.push(
        `Navigation ${record.id} (site ${record.site_id ?? "missing"}): ${reason.join(", ")}.`,
      );
    }
  }
  return problems;
}
