import type { Field } from "payload";
import { LOCALE_CODES } from "@/lib/locales";
import { isApiToken, type AccessUser } from "@/access/roles";

const deny = () => false;
const serverWritten = { create: deny, update: deny };

export const authorField: Field = {
  name: "updatedBy",
  type: "relationship",
  relationTo: "users",
  access: {
    ...serverWritten,
    read: ({ req }) => !isApiToken(req.user as AccessUser),
  },
  admin: { readOnly: true, position: "sidebar" },
};

export const publicationFields: Field[] = [
  {
    name: "languages",
    type: "select",
    hasMany: true,
    options: [
      { label: "English", value: "en" },
      { label: "فارسی", value: "fa" },
    ] satisfies { label: string; value: (typeof LOCALE_CODES)[number] }[],
    admin: { position: "sidebar" },
  },
  {
    name: "approvals",
    type: "json",
    hidden: true,
    access: { ...serverWritten, read: deny },
  },
  authorField,
];
