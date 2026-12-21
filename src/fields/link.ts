import type { Field } from "payload";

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
  },
  { name: "newTab", type: "checkbox", defaultValue: false },
];
