export const LOCALE_CODES = ["fa", "en"] as const;
export type LocaleCode = (typeof LOCALE_CODES)[number];

/** The installation's default language, from the running config. */
export function defaultLocaleOf(config: { localization: unknown }): LocaleCode {
  const { defaultLocale } = config.localization as { defaultLocale: string };
  return defaultLocale as LocaleCode;
}

export function isLocaleCode(value: unknown): value is LocaleCode {
  return (
    typeof value === "string" &&
    (LOCALE_CODES as readonly string[]).includes(value)
  );
}
