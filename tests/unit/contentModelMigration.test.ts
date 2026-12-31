import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import baseline from "@/migrations/20261225_185340_unique_slugs_redirects.json";

const source = readFileSync(
  new URL(
    "../../src/migrations/20261230_130336_content_model.ts",
    import.meta.url,
  ),
  "utf8",
);

const exceptions = [
  "site_settings_social.platform",
  "site_settings_social.url",
  "navigation_items.type",
  "navigation_items_children.type",
  "navigation_items_localized.label",
  "navigation_items_children_localized.label",
  "footer_columns_links.type",
  "footer_columns_links_localized.label",
  "footer_columns_localized.title",
];

it("only adds schema objects and relaxes the nine approved columns", () => {
  const up = source.split("export async function down")[0]!;
  const statements = [
    ...up.matchAll(/db\.execute\(sql`([\s\S]*?)`\)/g),
  ].flatMap(([, body]) =>
    body!
      .split(";")
      .map((line) => line.trim())
      .filter(Boolean),
  );
  expect(statements.length).toBeGreaterThan(100);
  const relaxed: string[] = [];
  const added = new Set<string>();
  const newTables = new Set<string>();
  const oldTables = new Set(Object.keys(baseline.tables));
  const oldTypes = new Set(Object.keys(baseline.enums));
  for (const statement of statements) {
    const drop = statement.match(
      /^ALTER TABLE "([^"]+)" ALTER COLUMN "([^"]+)" DROP NOT NULL$/,
    );
    if (drop) {
      relaxed.push(`${drop[1]}.${drop[2]}`);
      continue;
    }
    const table = statement.match(/^CREATE TABLE "([^"]+)" \([\s\S]+\)$/);
    if (table) {
      expect(oldTables.has(`public.${table[1]}`), statement).toBe(false);
      newTables.add(table[1]!);
      continue;
    }
    const type = statement.match(
      /^CREATE TYPE "public"\."([^"]+)" AS ENUM\([\s\S]+\)$/,
    );
    if (type) {
      expect(oldTypes.has(`public.${type[1]}`), statement).toBe(false);
      continue;
    }
    const column = statement.match(
      /^ALTER TABLE "([^"]+)" ADD COLUMN "([^"]+)" [^;]+$/,
    );
    if (column) {
      expect(statement).not.toMatch(/\bNOT NULL\b|\bUNIQUE\b/);
      added.add(`${column[1]}.${column[2]}`);
      continue;
    }
    const foreign = statement.match(
      /^ALTER TABLE "([^"]+)" ADD CONSTRAINT "[^"]+" FOREIGN KEY \("([^"]+)"\) REFERENCES [^;]+$/,
    );
    if (foreign) {
      expect(
        newTables.has(foreign[1]!) || added.has(`${foreign[1]}.${foreign[2]}`),
        statement,
      ).toBe(true);
      continue;
    }
    expect(statement).toMatch(
      /^(?:CREATE (?:UNIQUE )?INDEX "[^"]+" ON "[^"]+" [^;]+|ALTER TYPE "public"\."[^"]+" ADD VALUE '[a-z]+'|LOCK TABLE [a-z_,\s]+ IN SHARE ROW EXCLUSIVE MODE)$/,
    );
  }
  expect(relaxed.sort()).toEqual(exceptions.sort());
  expect(up).toContain('CREATE UNIQUE INDEX "pages_fixed_template_unique"');
  expect(up.indexOf("LOCK TABLE")).toBeLessThan(
    up.indexOf("await navigationBackfillProblems"),
  );
  expect(up.indexOf("await navigationBackfillProblems")).toBeLessThan(
    up.indexOf("CREATE TYPE"),
  );
});
