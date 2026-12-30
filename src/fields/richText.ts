/**
 * The two rich-text editors, and the check every rich-text field gets on the
 * server.
 */
import {
  BlockquoteFeature,
  BoldFeature,
  InlineToolbarFeature,
  ItalicFeature,
  LinkFeature,
  OrderedListFeature,
  ParagraphFeature,
  UnorderedListFeature,
  lexicalEditor,
} from "@payloadcms/richtext-lexical";
import {
  ValidationError,
  type Field,
  type FieldHook,
  type SanitizedConfig,
} from "payload";
import { ArticleHeadingFeature } from "@/fields/articleHeading";
import { KeepStoredFormatsFeature } from "@/fields/keepStoredFormats";
import { trimSpaces, validateLink } from "@/lib/linkPolicy";
import {
  LINKABLE_COLLECTIONS,
  RichTextRefusal,
  checkRichText,
} from "@/lib/richTextPolicy";

/**
 * The link dialog with the CMS's link rule. Payload's own hook is replaced: it
 * percent-encodes every address it does not recognise, Persian paths included.
 */
const linkFeature = () =>
  LinkFeature({
    enabledCollections: [...LINKABLE_COLLECTIONS],
    fields: ({ defaultFields }) =>
      defaultFields.map((field) =>
        "name" in field && field.name === "url" && field.type === "text"
          ? ({
              ...field,
              hooks: { beforeChange: [({ value }) => trimSpaces(value)] },
              validate: (
                value: string | null | undefined,
                { siblingData }: { siblingData?: unknown },
              ) =>
                (siblingData as { linkType?: string } | undefined)?.linkType ===
                "internal"
                  ? true
                  : validateLink(value),
            } as typeof field)
          : field,
      ),
  });

/** For every rich-text field that names no editor of its own. */
export const defaultEditor = lexicalEditor({
  features: ({ defaultFeatures }) =>
    defaultFeatures.map((feature) =>
      feature.key === "link" ? linkFeature() : feature,
    ),
});

/** Marks a field whose content is limited to what `articleEditor` offers. */
export const ARTICLE = { article: true } as const;

/** Page and post bodies. */
export const articleEditor = lexicalEditor({
  features: [
    ParagraphFeature(),
    ArticleHeadingFeature(),
    BoldFeature(),
    ItalicFeature(),
    linkFeature(),
    UnorderedListFeature(),
    OrderedListFeature(),
    BlockquoteFeature(),
    InlineToolbarFeature(),
    KeepStoredFormatsFeature(),
  ],
});

type ByLocale = Record<string, unknown>;

/**
 * Checks the value being saved and the other languages kept beside it: a
 * restore or a duplicate brings those from somewhere else. Formatting already
 * held in a language is compared with that language only.
 */
export const checkRichTextField: FieldHook = ({
  field,
  req,
  siblingDocWithLocales,
  value,
}) => {
  const name = (field as { name: string }).name;
  const article = Boolean(
    (field as { custom?: { article?: boolean } }).custom?.article,
  );
  const check = (content: unknown, stored: unknown, locale?: string) => {
    try {
      return checkRichText(content, { article, stored });
    } catch (error) {
      if (!(error instanceof RichTextRefusal)) throw error;
      throw new ValidationError(
        {
          errors: [
            {
              path: name,
              message: locale ? `${error.message} (${locale})` : error.message,
            },
          ],
        },
        req.t,
      );
    }
  };
  const byLocale = (content: ByLocale, stored: ByLocale) =>
    Object.fromEntries(
      Object.entries(content).map(([locale, one]) => [
        locale,
        check(one, stored[locale], locale),
      ]),
    );

  const held = siblingDocWithLocales?.[name];
  if (!(field as { localized?: boolean }).localized) return check(value, held);
  const kept = (held && typeof held === "object" ? held : {}) as ByLocale;
  if ((req.locale as string) === "all") {
    return value && typeof value === "object"
      ? byLocale(value as ByLocale, kept)
      : value;
  }
  const own = kept[req.locale as string];
  if (held && typeof held === "object") {
    const others = { ...kept };
    delete others[req.locale as string];
    siblingDocWithLocales![name] = { ...kept, ...byLocale(others, others) };
  }
  return check(value, own);
};

function guard(fields: Field[]): void {
  for (const field of fields) {
    if (field.type === "richText") {
      // First, so that the value is judged as sent, before the editor's hooks.
      field.hooks = {
        ...field.hooks,
        beforeChange: [
          checkRichTextField,
          ...(field.hooks?.beforeChange ?? []),
        ],
      };
    } else if (field.type === "tabs") {
      for (const tab of field.tabs) guard(tab.fields);
    } else if (field.type === "blocks") {
      for (const block of field.blocks) guard(block.fields);
    } else if ("fields" in field) {
      guard(field.fields);
    }
  }
}

/** Applied to the finished config, so a new rich-text field is covered too. */
export function applyRichTextChecks(config: SanitizedConfig): void {
  for (const collection of config.collections) {
    if (!collection.slug.startsWith("payload-")) {
      guard(collection.fields as Field[]);
    }
  }
}
