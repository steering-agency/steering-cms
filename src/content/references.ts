import type { CollectionSlug, Payload, PayloadRequest } from "payload";
import type { ContentIssue } from "@/blocks/validation";
import { extractID } from "@/lib/extractID";
import { localized, walkContent } from "./fields";
import { mainRow } from "./state";
import { items, object, type ContentData } from "./values";

type Relation = {
  collection: CollectionSlug;
  id: number | string;
  path: string;
  mime?: unknown;
  kind?: unknown;
  legacy?: boolean;
};

function fromRichText(
  value: unknown,
  path: string,
  add: (relation: Relation) => void,
) {
  const descend = (value: unknown) => {
    const node = object(value);
    const fields = object(node.fields);
    const target =
      fields.linkType === "internal"
        ? object(fields.doc)
        : node.type === "upload" || node.type === "relationship"
          ? node
          : {};
    const id = extractID(target.value);
    if (id !== null && typeof target.relationTo === "string") {
      add({ collection: target.relationTo as CollectionSlug, id, path });
    }
    items(node.children).forEach(descend);
  };
  descend(object(value).root);
}

export function referencesOf(
  payload: Payload,
  collection: CollectionSlug,
  doc: ContentData,
): Relation[] {
  const relations: Relation[] = [];
  const add = (relation: Relation) => relations.push(relation);
  walkContent(
    payload,
    payload.collections[collection]!.config.flattenedFields,
    doc,
    {
      field: ({ field, value, path }) => {
        if (field.type === "richText") {
          const values = localized(field)
            ? Object.values(object(value))
            : [value];
          values.forEach((content) => fromRichText(content, path, add));
        } else if (
          (field.type === "relationship" || field.type === "upload") &&
          !["site", "updatedBy"].includes(field.name)
        ) {
          const legacy = collection === "projects" && field.name === "gallery";
          const values = field.hasMany ? items(value) : [value];
          for (const raw of values) {
            const name =
              typeof field.relationTo === "string"
                ? field.relationTo
                : object(raw).relationTo;
            const id = extractID(
              typeof field.relationTo === "string" ? raw : object(raw).value,
            );
            if (id !== null && typeof name === "string") {
              add({
                collection: name as CollectionSlug,
                id,
                path,
                mime: field.custom?.mime,
                kind: field.custom?.categoryKind,
                legacy,
              });
            }
          }
        }
      },
    },
  );
  return relations;
}

export type ResolvedReferences = {
  found: { reference: Relation; target: ContentData }[];
  issues: ContentIssue[];
};

export async function resolveReferences(
  req: PayloadRequest,
  collection: CollectionSlug,
  doc: ContentData,
): Promise<ResolvedReferences> {
  const found: ResolvedReferences["found"] = [];
  const issues: ContentIssue[] = [];
  const site = extractID(doc.site);
  const cache = new Map<string, ContentData>();
  for (const reference of referencesOf(req.payload, collection, doc)) {
    const key = `${reference.collection}:${reference.id}`;
    const allowed =
      req.payload.collections[reference.collection] &&
      ["pages", "posts", "projects", "categories", "media"].includes(
        reference.collection,
      ) &&
      !(
        reference.collection === "projects" &&
        req.payload.collections.projects.config.admin.hidden === true
      );
    const target =
      cache.get(key) ??
      (allowed ? await mainRow(req, reference.collection, reference.id) : {});
    cache.set(key, target);
    const targetSite = extractID(target.site);
    const mime = String(target.mimeType ?? "");
    if (
      site == null ||
      targetSite == null ||
      String(site) !== String(targetSite)
    ) {
      issues.push({
        path: reference.path,
        message: "Choose an existing record from this site.",
      });
    } else if (
      (reference.mime === "image" && !mime.startsWith("image/")) ||
      (reference.mime === "video" && mime !== "video/mp4") ||
      (reference.kind && reference.kind !== target.kind)
    ) {
      issues.push({
        path: reference.path,
        message: "Choose a record of the required type.",
      });
    } else {
      found.push({ reference, target });
    }
  }
  return { found, issues };
}
