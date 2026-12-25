import type { Field } from "payload";
import { trimSpaces, validateLink } from "@/lib/linkPolicy";

/** Navigation and footer links may also be a #fragment or a ?query. */
const validateMenuLink = (value: unknown) =>
  validateLink(value, { inPage: true });

/** Shared link fields for navigation and footer. */
export const linkFields: Field[] = [
  { name: "label", type: "text", localized: true, required: true },
  {
    name: "type",
    type: "select",
    required: true,
    defaultValue: "internal",
    options: [
      { label: "Internal", value: "internal" },
      { label: "External", value: "external" },
    ],
  },
  {
    name: "reference",
    type: "relationship",
    relationTo: ["pages", "posts", "projects"],
    admin: { condition: (_, sibling) => sibling?.type === "internal" },
  },
  {
    name: "url",
    type: "text",
    admin: { condition: (_, sibling) => sibling?.type === "external" },
    validate: (value: string | null | undefined) =>
      value ? validateMenuLink(value) : true,
    hooks: {
      beforeValidate: [
        // Payload does not validate a field its condition hides, but the API
        // still returns it, so drop an unsafe value left on an internal link.
        ({ value, siblingData }) => {
          const link = trimSpaces(value);
          return siblingData?.type === "external" ||
            !link ||
            validateMenuLink(link) === true
            ? link
            : null;
        },
      ],
    },
  },
  { name: "newTab", type: "checkbox", defaultValue: false },
];
