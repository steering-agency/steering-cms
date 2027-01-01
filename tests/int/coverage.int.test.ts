/**
 * Fails when something added later is left out of the rules that apply to
 * every collection of its kind.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Field, Payload, SanitizedCollectionConfig } from "payload";
import { maskTokenRead, enforceTokenQuery } from "@/content/tokenReads";
import { LANGUAGE_COLLECTIONS } from "@/content/state";
import { draftRestoresOnly } from "@/endpoints/restoreAsDraft";
import { checkRichTextField } from "@/fields/richText";
import { fa } from "@payloadcms/translations/languages/fa";
import { keepSite } from "@/hooks/keepSite";
import { noLanguageFallback } from "@/hooks/noLanguageFallback";
import { readOwnLanguageOnly } from "@/hooks/readOwnLanguageOnly";
import { refuseSingleLanguagePublish } from "@/hooks/refuseSingleLanguagePublish";
import { SITE_OWNED } from "@/lib/siteOwned";
import { VERSIONS_PER_DOC } from "@/lib/versionRetention";
import { getTestPayload } from "./helpers";

type Found = { field: Field; path: string };

function fields(list: Field[], prefix = ""): Found[] {
  return list.flatMap((field) => {
    const path = "name" in field ? `${prefix}${field.name}` : prefix;
    const here = [{ field, path }];
    const inner = "name" in field ? `${path}.` : prefix;
    if (field.type === "tabs") {
      return here.concat(
        field.tabs.flatMap((tab) => fields(tab.fields, prefix)),
      );
    }
    if (field.type === "blocks") {
      return here.concat(
        field.blocks.flatMap((block) => fields(block.fields, inner)),
      );
    }
    return "fields" in field ? here.concat(fields(field.fields, inner)) : here;
  });
}

type LinkProps = {
  fields: {
    name: string;
    validate?: (value: string, options: object) => true | string;
  }[];
};

type Editor = {
  editorConfig: {
    resolvedFeatureMap: Map<string, { sanitizedServerFeatureProps?: unknown }>;
  };
};

describe("coverage of the editorial rules", () => {
  let payload: Payload;
  let collections: SanitizedCollectionConfig[];

  beforeAll(async () => {
    payload = await getTestPayload();
    collections = payload.config.collections.filter(
      (collection) => !collection.slug.startsWith("payload-"),
    );
  });

  const drafted = () =>
    collections.filter((collection) => collection.versions?.drafts);

  it("gives every draft collection the draft-only restore", () => {
    expect(drafted().map((c) => c.slug)).toEqual(
      expect.arrayContaining([
        "pages",
        "posts",
        "projects",
        "site-settings",
        "navigation",
        "footer",
      ]),
    );
    for (const collection of drafted()) {
      const endpoints = collection.endpoints || [];
      const answering = endpoints.find(
        (e) => e.method === "post" && e.path === "/versions/:id",
      );
      expect(answering?.custom, collection.slug).toMatchObject({
        restoresAsDraft: true,
      });
      expect(collection.hooks.beforeOperation, collection.slug).toContain(
        draftRestoresOnly,
      );
      expect(
        collection.versions!.maxPerDoc,
        collection.slug,
      ).toBeLessThanOrEqual(VERSIONS_PER_DOC);
    }
  });

  it("has no global with drafts, which would need its own restore", () => {
    for (const global of payload.config.globals) {
      expect(global.versions?.drafts, global.slug).toBeFalsy();
    }
  });

  it("lists every collection that belongs to a site", () => {
    const owned = collections.filter((collection) =>
      collection.fields.some((f) => "name" in f && f.name === "site"),
    );
    expect(owned.map((c) => c.slug).sort()).toEqual([...SITE_OWNED].sort());
    // Every relationship to a site is one of these, or a user's memberships.
    for (const collection of collections) {
      for (const { field, path } of fields(collection.fields)) {
        if (field.type !== "relationship" || field.relationTo !== "sites") {
          continue;
        }
        expect(
          [...SITE_OWNED.map((s) => `${s}:site`), "users:sites.site"],
          `${collection.slug}:${path}`,
        ).toContain(`${collection.slug}:${path}`);
      }
    }
    for (const slug of SITE_OWNED) {
      const collection = collections.find((c) => c.slug === slug)!;
      expect(collection.hooks.beforeValidate, slug).toContain(keepSite);
    }
  });

  it("switches a requested fallback language off on every collection", () => {
    for (const collection of collections) {
      expect(collection.hooks.beforeOperation, collection.slug).toContain(
        noLanguageFallback,
      );
    }
  });

  it("reads one language at a time on every collection", () => {
    for (const collection of collections) {
      const { slug, hooks } = collection;
      const language = hooks.beforeRead.indexOf(readOwnLanguageOnly);
      expect(language, slug).toBeGreaterThanOrEqual(0);
      if (
        [...LANGUAGE_COLLECTIONS, "redirects"].some((entry) => entry === slug)
      ) {
        const mask = hooks.beforeRead.indexOf(maskTokenRead);
        expect(mask, slug).toBeGreaterThanOrEqual(0);
        expect(mask, slug).toBeLessThan(language);
        expect(hooks.beforeOperation, slug).toContain(enforceTokenQuery);
      }
    }
  });

  it("refuses single-language publishing on every collection", () => {
    for (const collection of collections) {
      expect(collection.hooks.beforeOperation[0], collection.slug).toBe(
        refuseSingleLanguagePublish,
      );
    }
  });

  const richText = () =>
    collections.flatMap((collection) =>
      fields(collection.fields)
        .filter(({ field }) => field.type === "richText")
        .map(({ field, path }) => ({
          name: `${collection.slug}.${path}`,
          field: field as Extract<Field, { type: "richText" }>,
        })),
    );

  it("checks every rich-text field, on the server and in the editor", () => {
    expect(
      richText()
        .map((r) => r.name)
        .sort(),
    ).toEqual(["pages.content", "posts.content", "projects.content"]);
    for (const { name, field } of richText()) {
      expect(field.hooks?.beforeChange?.[0], name).toBe(checkRichTextField);
      const link = (
        field.editor as unknown as Editor
      ).editorConfig.resolvedFeatureMap.get("link")!;
      const url = (link.sanitizedServerFeatureProps as LinkProps).fields.find(
        (f) => f.name === "url",
      )!;
      const validate = (value: string) =>
        url.validate!(value, { siblingData: { linkType: "custom" } });
      for (const bad of [
        "javascript:alert(1)",
        "data:text/html,x",
        "//evil.example",
        "/a\\b",
        "https://",
      ]) {
        expect(validate(bad), `${name} ${bad}`).not.toBe(true);
      }
      expect(validate("https://example.com/مسیر"), name).toBe(true);
      expect(validate("/درباره-ما"), name).toBe(true);
    }
  });

  it("offers pages and posts only the approved features", () => {
    for (const { name, field } of richText()) {
      const offered = [
        ...(
          field.editor as unknown as Editor
        ).editorConfig.resolvedFeatureMap.keys(),
      ].sort();
      if (name === "projects.content") {
        expect(offered, name).toContain("upload");
        continue;
      }
      expect(offered, name).toEqual(
        [
          "blockquote",
          "bold",
          "heading",
          "italic",
          // No button: only keeps formatting a document already holds.
          "keepStoredFormats",
          "link",
          "orderedList",
          "paragraph",
          "toolbarInline",
          "unorderedList",
        ].sort(),
      );
    }
  });

  it("gives pages and posts the headings that keep a stored level", () => {
    for (const { name, field } of richText()) {
      if (name === "projects.content") continue;
      const heading = (
        field.editor as unknown as Editor
      ).editorConfig.resolvedFeatureMap.get("heading")!;
      expect((heading as { ClientFeature?: unknown }).ClientFeature, name).toBe(
        "@/fields/articleHeading.client#ArticleHeadingFeatureClient",
      );
    }
  });

  it("words the admin's restore in both languages", () => {
    const words = payload.config.i18n.translations as unknown as Record<
      string,
      { version: Record<string, string> }
    >;
    expect(words.en!.version.restoreThisVersion).toBe("Restore as draft");
    expect(words.en!.version.aboutToRestore).toContain("as a draft");
    expect(words.fa!.version.restoreThisVersion).toBe(
      fa.translations.version.restoreAsDraft,
    );
    expect(words.fa!.version.aboutToRestore).toContain("پیش‌نویس");
    for (const lang of ["en", "fa"]) {
      expect(words[lang]!.version.aboutToRestore).toContain("{{versionDate}}");
    }
  });
});
