import type {
  ArrayField,
  Field,
  SelectField,
  TextField,
  TextareaField,
  UploadField,
} from "payload";
import { trimSpaces, validateLink } from "@/lib/linkPolicy";

export const publishRequired = { publishRequired: true } as const;

export const PLATFORMS = [
  "linkedin",
  "instagram",
  "x",
  "facebook",
  "youtube",
  "telegram",
  "website",
  "behance",
  "dribbble",
  "aparat",
  "whatsapp",
] as const;

export const text = (
  name: string,
  maxLength: number,
  required = false,
  localized = true,
): TextField & { hasMany?: false } => ({
  name,
  type: "text",
  localized,
  maxLength,
  custom: required ? publishRequired : undefined,
});

export const body = (name = "body", maxLength?: number): TextareaField => ({
  name,
  type: "textarea",
  localized: true,
  maxLength,
});

export const choice = (
  name: string,
  options: readonly string[],
  {
    defaultValue,
    required = true,
  }: { defaultValue?: string; required?: boolean } = {},
): SelectField => ({
  name,
  type: "select",
  options: [...options],
  defaultValue,
  custom: required ? publishRequired : undefined,
});

export const rows = (
  name: string,
  maxRows: number,
  fields: Field[],
  min = 0,
): ArrayField => ({
  name,
  type: "array",
  maxRows,
  fields,
  custom: { publishMinRows: min },
});

export const media = (
  name: string,
  mime: "image" | "video",
  required = false,
): UploadField => ({
  name,
  type: "upload",
  relationTo: "media",
  custom: { mime, publishRequired: required },
});

const shortKey = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const isIdentifier = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 64 && shortKey.test(value);

export const identifier = (
  name: "artworkKey" | "logoArtworkKey" | "iconKey" | "styleKey",
  required = false,
): TextField => ({
  ...text(name, 64, required, false),
  validate: (value) =>
    value == null ||
    value === "" ||
    isIdentifier(value) ||
    "Use a lowercase identifier with letters, digits and single hyphens.",
});

export const address = (name = "url", required = true): TextField => ({
  name,
  type: "text",
  custom: { publishRequired: required },
  validate: (value) =>
    (!required && (value == null || value === "")) || validateLink(value),
  hooks: { beforeValidate: [({ value }) => trimSpaces(value)] },
});

export const platformLinks = (maxRows: number): ArrayField =>
  rows("links", maxRows, [choice("platform", PLATFORMS), address()]);
