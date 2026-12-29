import {
  ValidationError,
  type Field,
  type FieldHook,
  type TextFieldSingleValidation,
} from "payload";
import {
  siteID,
  slugTaken,
  slugTakenMessage,
  type SlugCollection,
} from "@/hooks/uniqueSlugs";
import {
  LOCALE_CODES,
  defaultLocaleOf,
  isLocaleCode,
  type LocaleCode,
} from "@/lib/locales";

/** One suffix per duplication, shared by every language of the copy. */
const copySuffixes = new WeakMap<object, string>();

/**
 * `<site>:<slug>` while the document is published, written by a database
 * trigger and unique per language. Whatever the application stores is replaced.
 */
export const slugKeyField: Field = {
  name: "slugKey",
  type: "text",
  localized: true,
  unique: true,
  hidden: true,
  access: {
    create: () => false,
    read: () => false,
    update: () => false,
  },
  hooks: { beforeDuplicate: [() => undefined] },
};

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const SLUG_MAX_LENGTH = 100;

export const SLUG_NEEDED =
  "Type a slug: the title has no Latin letters to make one from.";

export const SLUG_FORMAT =
  "Enter a Latin slug: lowercase letters, digits and hyphens only.";

export const SLUG_TOO_LONG = `Use at most ${SLUG_MAX_LENGTH} characters.`;

/** Lowercase Latin ASCII slug. Non-ASCII characters are stripped. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x00-\x7F]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const cut = (slug: string, length: number) =>
  slug.slice(0, length).replace(/-+$/, "");

/**
 * The slug a title gives, or "" when it has no Latin letters. Digits alone are
 * not taken: a year in a title of another script would become the address.
 */
export function slugFromTitle(title: unknown): string {
  if (typeof title !== "string") return "";
  const slug = cut(slugify(title), SLUG_MAX_LENGTH);
  return /[a-z]/.test(slug) ? slug : "";
}

export function slugProblem(slug: string): string | null {
  if (slug === "") return SLUG_NEEDED;
  if (!SLUG_PATTERN.test(slug)) return SLUG_FORMAT;
  return slug.length > SLUG_MAX_LENGTH ? SLUG_TOO_LONG : null;
}

type PerLocale = Partial<Record<LocaleCode, unknown>>;

const firstText = (...values: unknown[]): string =>
  values.find((v): v is string => typeof v === "string" && v !== "") ?? "";

/**
 * The one slug every language of a document holds after a save. The default
 * language decides it. A save in another language keeps that slug, and sets it
 * only while the default language has none.
 */
export function sharedSlug(save: {
  /** The value being saved: a string, or one per language for `locale=all`. */
  incoming: unknown;
  /** What the document holds, by language. */
  existing: PerLocale | null | undefined;
  locale: unknown;
  defaultLocale: LocaleCode;
}): string {
  const { incoming, locale, defaultLocale } = save;
  const existing = save.existing ?? {};
  const own = existing[defaultLocale];
  const sent: PerLocale =
    locale === "all"
      ? incoming && typeof incoming === "object"
        ? (incoming as PerLocale)
        : {}
      : isLocaleCode(locale)
        ? { [locale]: incoming }
        : {};
  // An emptied field in the default language is not filled from the old value.
  const chosen = sent[defaultLocale];
  if (typeof chosen === "string") return chosen;
  return firstText(own, ...Object.values(sent), ...Object.values(existing));
}

export const everyLocale = (slug: string): Record<LocaleCode, string> =>
  Object.fromEntries(LOCALE_CODES.map((code) => [code, slug])) as Record<
    LocaleCode,
    string
  >;

/**
 * Gives every language the same slug. It runs for drafts too, which skip
 * validation, so that no slug is ever stored empty or malformed.
 */
const shareSlug: FieldHook = ({ req, siblingDocWithLocales, value }) => {
  const slug = sharedSlug({
    incoming: value,
    existing: siblingDocWithLocales?.slug as PerLocale | undefined,
    locale: req.locale,
    defaultLocale: defaultLocaleOf(req.payload.config),
  });
  const problem = slugProblem(slug);
  if (problem) {
    throw new ValidationError(
      { errors: [{ path: "slug", message: problem }] },
      req.t,
    );
  }
  if ((req.locale as string) === "all") return everyLocale(slug);
  // Payload builds the other languages from this object after the hooks.
  if (siblingDocWithLocales) siblingDocWithLocales.slug = everyLocale(slug);
  return slug;
};

/**
 * Per-site unique, Latin ASCII slug, the same in every language. Filled from
 * the default language's title when empty.
 */
export function slugField(options: { collection: SlugCollection }): Field {
  return {
    name: "slug",
    type: "text",
    localized: true,
    index: true,
    required: true,
    admin: {
      position: "sidebar",
      description:
        "Lowercase Latin letters, digits and hyphens. Made from the title when empty. All languages share it; change it in the default language.",
    },
    // Read-only in the other languages: the server sets it there.
    access: {
      update: ({ req }) =>
        (req.locale as string) === "all" ||
        req.locale === defaultLocaleOf(req.payload.config),
    },
    hooks: {
      beforeValidate: [
        ({ req, siblingData, value }) => {
          if (typeof value === "string" && value.trim() !== "") {
            return value.trim();
          }
          const title = (siblingData as { title?: unknown } | undefined)?.title;
          if ((req.locale as string) === "all") {
            if (value !== undefined && value !== null) return value;
            const byLocale = title as PerLocale | undefined;
            const made = slugFromTitle(
              byLocale?.[defaultLocaleOf(req.payload.config)],
            );
            return made === "" ? value : everyLocale(made);
          }
          return slugFromTitle(title) || value;
        },
      ],
      beforeChange: [shareSlug],
      beforeDuplicate: [
        ({ value, data }) => {
          if (typeof value !== "string" || value === "" || !data) return value;
          const suffix =
            copySuffixes.get(data) ?? crypto.randomUUID().slice(0, 4);
          copySuffixes.set(data, suffix);
          const tail = `-copy-${suffix}`;
          return `${cut(value, SLUG_MAX_LENGTH - tail.length)}${tail}`;
        },
      ],
    },
    validate: (async (value, { req, id, data }) => {
      const problem = slugProblem(value ?? "");
      if (problem) return problem;
      const site = siteID((data as { site?: unknown } | undefined)?.site);
      if (site === null) return true;
      const locale = isLocaleCode(req.locale)
        ? req.locale
        : defaultLocaleOf(req.payload.config);
      const claim = { site, locale, slug: value as string };
      return (await slugTaken(req, options.collection, claim, id))
        ? slugTakenMessage(locale)
        : true;
    }) satisfies TextFieldSingleValidation,
  };
}
