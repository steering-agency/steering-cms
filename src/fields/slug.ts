import {
  ValidationError,
  type Field,
  type FieldHook,
  type TextFieldSingleValidation,
} from "payload";
import {
  publishedSlugs,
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
import { SLUG_MAX_LENGTH, SLUG_PATTERN } from "@/lib/slugShape";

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

export { SLUG_MAX_LENGTH, SLUG_PATTERN };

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

const textOf = (slugs: PerLocale): Partial<Record<LocaleCode, string>> =>
  Object.fromEntries(
    LOCALE_CODES.flatMap((code) => {
      const slug = firstText(slugs[code]);
      return slug ? [[code, slug]] : [];
    }),
  );

/** Saved before languages shared a slug: each language has its own address. */
export const hasOwnAddresses = (slugs: PerLocale | null | undefined): boolean =>
  new Set(Object.values(textOf(slugs ?? {}))).size > 1;

export const ownAddressesMessage = (slugs: PerLocale) =>
  `Each language has its own address (${Object.entries(textOf(slugs))
    .map(([code, slug]) => `${code}: ${slug}`)
    .join(", ")}); none was changed. See "Legacy slugs" in the README.`;

export type SlugPlan =
  { slugs: Record<LocaleCode, string> } | { refusal: string };

/** The slug a `locale=all` write gives every language, or "". */
function oneSlugForAll(stated: unknown): string {
  if (!stated || typeof stated !== "object") return "";
  const values = LOCALE_CODES.map((code) => (stated as PerLocale)[code]);
  const [first] = values;
  return typeof first === "string" && values.every((v) => v === first)
    ? first.trim()
    : "";
}

/**
 * The slug of every language after a save.
 *
 * A document saved from now on has one slug. One saved before, whose languages
 * differ, keeps them: no save moves one of its addresses by the way. It changes
 * only when one slug is stated for every language (`locale=all`).
 */
export function planSlugs(save: {
  incoming: unknown;
  /** The `slug` the caller itself sent, before stored values were merged in. */
  stated: unknown;
  /** What the latest version holds, or the version being restored. */
  latest: PerLocale | null | undefined;
  /** What the published row holds; nothing while the document is offline. */
  published: PerLocale | null | undefined;
  locale: unknown;
  defaultLocale: LocaleCode;
  update: boolean;
  publishing: boolean;
  restoring: boolean;
}): SlugPlan {
  const { incoming, locale, defaultLocale } = save;
  const latest = textOf(save.latest ?? {});
  const published = textOf(save.published ?? {});
  const stored = () => {
    const other = firstText(latest[defaultLocale], ...Object.values(latest));
    return Object.fromEntries(
      LOCALE_CODES.map((code) => [code, latest[code] ?? other]),
    ) as Record<LocaleCode, string>;
  };
  // A version is brought back as it was.
  if (save.restoring) return { slugs: stored() };

  const sent: PerLocale =
    locale === "all"
      ? incoming && typeof incoming === "object"
        ? (incoming as PerLocale)
        : {}
      : isLocaleCode(locale)
        ? { [locale]: incoming }
        : {};
  const forAll = locale === "all" ? oneSlugForAll(save.stated) : ("" as const);
  const split =
    save.update && (hasOwnAddresses(latest) || hasOwnAddresses(published));

  let next: Record<LocaleCode, string>;
  if (split && forAll !== "") {
    // Saved as a draft, the live addresses would stay and block publishing it.
    if (hasOwnAddresses(published) && !save.publishing) {
      return { refusal: ownAddressesMessage(published) };
    }
    return { slugs: everyLocale(forAll) };
  } else if (split) {
    const changed = LOCALE_CODES.some(
      (code) =>
        typeof sent[code] === "string" && sent[code] !== (latest[code] ?? ""),
    );
    if (changed) return { refusal: ownAddressesMessage(latest) };
    next = stored();
  } else {
    next = everyLocale(
      sharedSlug({ incoming, existing: latest, locale, defaultLocale }),
    );
  }

  // A restored or pending draft must not move one language's address alone.
  const moves =
    save.publishing &&
    LOCALE_CODES.some(
      (code) => published[code] && next[code] !== published[code],
    );
  if (moves && (hasOwnAddresses(published) || hasOwnAddresses(next))) {
    const own = hasOwnAddresses(published) ? published : next;
    return { refusal: ownAddressesMessage(own) };
  }
  return { slugs: next };
}

/**
 * Stores what `planSlugs` decides. It runs for drafts too, which skip
 * validation, so that no new slug is ever stored empty or malformed.
 */
const shareSlug =
  (collection: SlugCollection): FieldHook =>
  async ({
    data,
    operation,
    originalDoc,
    req,
    siblingDocWithLocales,
    value,
  }) => {
    const update = operation === "update";
    const restoring = Boolean(req.context.isRestoringVersion);
    const latest = siblingDocWithLocales?.slug as PerLocale | undefined;
    const refuse = (message: string) =>
      new ValidationError({ errors: [{ path: "slug", message }] }, req.t);

    const publishing = data?._status === "published";
    const published = update
      ? await publishedSlugs(req, collection, originalDoc!.id)
      : undefined;

    const plan = planSlugs({
      incoming: value,
      stated: req.context.statedSlug,
      latest,
      published,
      locale: req.locale,
      defaultLocale: defaultLocaleOf(req.payload.config),
      update,
      publishing,
      restoring,
    });
    if ("refusal" in plan) throw refuse(plan.refusal);

    // A stored slug, however old, does not stop an unrelated save. One that is
    // being set, or going live for the first time, must be well formed.
    for (const code of LOCALE_CODES) {
      const slug = plan.slugs[code];
      const stored = update && slug !== "" && slug === latest?.[code];
      const kept = stored && (!publishing || slug === published?.[code]);
      if (restoring || kept) continue;
      const problem = slugProblem(slug);
      if (problem) throw refuse(problem);
    }
    if ((req.locale as string) === "all") return plan.slugs;
    // Payload builds the other languages from this object after the hooks.
    if (siblingDocWithLocales) siblingDocWithLocales.slug = plan.slugs;
    return plan.slugs[req.locale as LocaleCode];
  };

/**
 * Per-site unique, Latin ASCII slug, the same in every language. Filled from
 * the default language's title when empty.
 */
export function slugField(options: {
  collection: SlugCollection;
  titleField?: string;
}): Field {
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
          const title = (siblingData as Record<string, unknown> | undefined)?.[
            options.titleField ?? "title"
          ];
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
      beforeChange: [shareSlug(options.collection)],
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
    validate: (async (value, { req, id, data, operation, previousValue }) => {
      // An unchanged slug is not judged again: see `shareSlug`.
      const stored =
        operation === "update" && Boolean(value) && value === previousValue;
      const problem = stored ? null : slugProblem(value ?? "");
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
