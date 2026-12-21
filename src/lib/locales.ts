export const LOCALE_CODES = ["fa", "en"] as const;
export type LocaleCode = (typeof LOCALE_CODES)[number];

export function isLocaleCode(value: unknown): value is LocaleCode {
  return (
    typeof value === "string" &&
    (LOCALE_CODES as readonly string[]).includes(value)
  );
}
