import type {
  CollectionBeforeReadHook,
  FlattenedBlock,
  FlattenedField,
  Payload,
} from "payload";

type Values = Record<string, unknown>;

function drop(
  payload: Payload,
  fields: FlattenedField[],
  data: unknown,
  others: string[],
): void {
  if (!data || typeof data !== "object") return;
  for (const field of fields) {
    const value = (data as Values)[field.name];
    if (!value || typeof value !== "object") continue;
    if ("localized" in field && field.localized) {
      for (const code of others) delete (value as Values)[code];
    } else if (field.type === "group" || field.type === "tab") {
      drop(payload, field.flattenedFields, value, others);
    } else if (field.type === "array") {
      for (const row of value as unknown[]) {
        drop(payload, field.flattenedFields, row, others);
      }
    } else if (field.type === "blocks") {
      const blocks = (field.blockReferences ?? field.blocks).map((block) =>
        typeof block === "string"
          ? (payload.blocks as Record<string, FlattenedBlock>)[block]!
          : block,
      );
      for (const row of value as { blockType?: string }[]) {
        const block = blocks.find(({ slug }) => slug === row.blockType);
        if (block) drop(payload, block.flattenedFields, row, others);
      }
    }
  }
}

/**
 * Removes the other languages from a stored document before a read turns it
 * into one language. `findVersionByID` takes the caller's fallback language
 * before any hook can switch it off; this leaves it nothing to fill from.
 * `beforeRead` runs on reads only, while every language is still present.
 */
export const readOwnLanguageOnly: CollectionBeforeReadHook = ({
  collection,
  doc,
  req,
}) => {
  const { localization } = req.payload.config;
  if (!localization || req.locale === "all") return doc;
  const others = localization.localeCodes.filter((code) => code !== req.locale);
  drop(req.payload, collection.flattenedFields, doc, others);
  return doc;
};
