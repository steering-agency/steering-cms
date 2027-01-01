import type { FlattenedBlock, FlattenedField, Payload } from "payload";
import { items, object, type ContentData } from "./values";

type FieldVisit = {
  field: FlattenedField;
  value: unknown;
  data: ContentData;
  path: string;
  key: string;
};

type RowVisit = { value: ContentData; path: string; block?: FlattenedBlock };

type Visitors = {
  field?: (entry: FieldVisit) => void;
  row?: (entry: RowVisit) => void;
};

const join = (parent: string, name: string) =>
  parent ? `${parent}.${name}` : name;

/** Walk the shared structure with both an editor path and a stable approval key. */
export function walkContent(
  payload: Payload,
  fields: readonly FlattenedField[],
  data: ContentData,
  visitors: Visitors,
  parent = "",
  parentKey = "",
): void {
  for (const field of fields) {
    const { name } = field;
    const value = data[name];
    const path = join(parent, name);
    const key = parentKey.includes(":")
      ? `${parentKey}:${name}`
      : join(parentKey, name);
    visitors.field?.({ field, value, data, path, key });

    if (field.type === "group" || field.type === "tab") {
      walkContent(
        payload,
        field.flattenedFields,
        object(value),
        visitors,
        path,
        key,
      );
    } else if (field.type === "array" || field.type === "blocks") {
      for (const [index, rowValue] of items(value).entries()) {
        const row = object(rowValue);
        const rowPath = `${path}.${index}`;
        const rowKey = `${key}:${String(row.id ?? "")}`;
        const blocks =
          field.type === "blocks"
            ? (field.blockReferences ?? field.blocks)
            : [];
        const block = blocks
          .map((entry) =>
            typeof entry === "string"
              ? (payload.blocks as Record<string, FlattenedBlock>)[entry]
              : entry,
          )
          .find((entry) => entry?.slug === row.blockType);
        visitors.row?.({ value: row, path: rowPath, block });
        if (field.type === "array") {
          walkContent(
            payload,
            field.flattenedFields,
            row,
            visitors,
            rowPath,
            rowKey,
          );
        } else if (block) {
          walkContent(
            payload,
            block.flattenedFields,
            row,
            visitors,
            rowPath,
            `${rowKey}:${block.slug}`,
          );
        }
      }
    }
  }
}

export const localized = (field: FlattenedField) =>
  "localized" in field && field.localized === true;
