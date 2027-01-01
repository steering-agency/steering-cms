import type { Field } from "payload";
import { media } from "./contentModel";

export const seoField: Field = {
  name: "seo",
  type: "group",
  fields: [
    { name: "metaTitle", type: "text", localized: true, maxLength: 70 },
    {
      name: "metaDescription",
      type: "textarea",
      localized: true,
      maxLength: 170,
    },
    media("ogImage", "image"),
    {
      name: "canonicalUrl",
      type: "text",
      localized: true,
      validate: (value: string | null | undefined) => {
        if (!value) return true;
        try {
          const url = new URL(value);
          return url.protocol === "https:"
            ? true
            : "Canonical URL must be an absolute https:// URL.";
        } catch {
          return "Canonical URL must be an absolute https:// URL.";
        }
      },
    },
    { name: "noIndex", type: "checkbox", defaultValue: false },
  ],
};
