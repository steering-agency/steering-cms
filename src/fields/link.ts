import type { Field } from "payload";
import { contentLinkFields } from "./contentLink";

/** Navigation and footer links share the same persisted fields. */
export const linkFields: Field[] = [
  ...contentLinkFields(true),
  { name: "visible", type: "checkbox", defaultValue: true },
];
