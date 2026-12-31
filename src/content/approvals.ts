import { createHash } from "node:crypto";
import type { CollectionSlug, FlattenedField, Payload } from "payload";
import type { LocaleCode } from "@/lib/locales";
import { localized, walkContent } from "./fields";
import { object, type ContentData } from "./values";

export type Approval = {
  approvedBy: number | string | null;
  approvedAt: string;
  fingerprint: string;
};

export type Approvals = Partial<Record<LocaleCode, Approval>>;
export const approvalsOf = (doc: ContentData): Approvals =>
  object(doc.approvals) as Approvals;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const record = object(value);
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function localeEntries(
  payload: Payload,
  fields: readonly FlattenedField[],
  doc: ContentData,
  locale: LocaleCode,
): [string, unknown][] {
  const entries: [string, unknown][] = [];
  walkContent(payload, fields, doc, {
    field: ({ field, value, key }) => {
      if (localized(field) && field.name !== "slugKey") {
        entries.push([key, object(value)[locale] ?? null]);
      }
    },
  });
  return entries.sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1));
}

export function fingerprint(
  payload: Payload,
  collection: CollectionSlug,
  doc: ContentData,
  locale: LocaleCode,
): string {
  const fields = payload.collections[collection]!.config.flattenedFields;
  const value = {
    collection,
    document: String(doc.id),
    locale,
    entries: localeEntries(payload, fields, doc, locale),
  };
  return createHash("sha256").update(canonical(value), "utf8").digest("hex");
}
