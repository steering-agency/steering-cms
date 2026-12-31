import type { Field, GroupField } from "payload";
import { trimSpaces, validateLink } from "@/lib/linkPolicy";
import { choice, text } from "./contentModel";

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

export const contentLinkFields = (inPage = false): Field[] => [
  text("label", 80, true),
  choice("type", LINK_TYPES, { defaultValue: "internal" }),
  {
    name: "reference",
    type: "relationship",
    relationTo: [...LINK_TARGETS],
    admin: { condition: targetIs("internal") },
  },
  {
    name: "url",
    type: "text",
    admin: { condition: targetIs("external") },
    validate: (value: string | null | undefined) =>
      value == null || value === "" || validateLink(value, { inPage }),
    hooks: {
      beforeValidate: [
        ({ value, siblingData }) => {
          const link = trimSpaces(value);
          return siblingData?.type === "external" ||
            !link ||
            validateLink(link, { inPage }) === true
            ? link
            : null;
        },
      ],
    },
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
    hooks: {
      beforeValidate: [
        ({ value, siblingData }) => {
          const link = trimSpaces(value);
          return siblingData?.type === "path" || !link || sitePath(link)
            ? link
            : null;
        },
      ],
    },
  },
  { name: "newTab", type: "checkbox", defaultValue: false },
];

export const button = (): GroupField => ({
  name: "button",
  type: "group",
  fields: contentLinkFields().map((field) =>
    "name" in field && field.name === "type" && field.type === "select"
      ? { ...field, defaultValue: undefined }
      : field,
  ),
  custom: { button: true },
});
