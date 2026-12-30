import type { CollectionSlug, Field, GroupField } from "payload";
import { trimSpaces, validateLink } from "@/lib/linkPolicy";
import { address, choice, text } from "./contentModel";

export const LINK_TARGETS = [
  "pages",
  "posts",
  "projects",
  "categories",
] as const;
export const LINK_TYPES = ["internal", "external", "path"] as const;

export const externalAddress = (value: unknown): boolean =>
  typeof value === "string" &&
  !value.startsWith("/") &&
  validateLink(value) === true;

export const sitePath = (value: unknown): boolean =>
  typeof value === "string" &&
  value.startsWith("/") &&
  validateLink(value) === true;

const targetIs =
  (type: string) => (_data: unknown, sibling: { type?: string }) =>
    sibling?.type === type;

export const contentLinkFields: Field[] = [
  text("label", 80, true),
  choice("type", LINK_TYPES, { defaultValue: "internal" }),
  {
    name: "reference",
    type: "relationship",
    relationTo: [...LINK_TARGETS] as CollectionSlug[],
    admin: { condition: targetIs("internal") },
  },
  {
    ...address("url", false),
    admin: { condition: targetIs("external") },
  },
  {
    name: "path",
    type: "text",
    admin: { condition: targetIs("path") },
    validate: (value: string | null | undefined) =>
      value == null ||
      value === "" ||
      sitePath(value) ||
      "Use a site path starting with a single /.",
    hooks: { beforeValidate: [({ value }) => trimSpaces(value)] },
  },
  { name: "newTab", type: "checkbox", defaultValue: false },
];

export const button = (): GroupField => ({
  name: "button",
  type: "group",
  fields: contentLinkFields.map((field) =>
    "name" in field && field.name === "type" && field.type === "select"
      ? { ...field, defaultValue: undefined }
      : field,
  ),
  custom: { button: true },
});
