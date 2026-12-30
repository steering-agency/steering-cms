import { describe, expect, it } from "vitest";
import {
  contentRegistry,
  templateNames,
} from "@/collections/extensions/content";
import { blockIssues } from "@/blocks/validation";
import { installationSupport, supportIssue } from "@/content/websiteSupport";
import { pageIssue, templateIssue } from "@/templates/validation";

const fa = (value: string) => ({ fa: value });

describe("content registration and templates", () => {
  it("registers ten shared block types and the three project section types", () => {
    expect(contentRegistry.blocks.map(({ slug }) => slug)).toEqual([
      "hero",
      "cardGrid",
      "mediaText",
      "contentList",
      "productCards",
      "logoStrip",
      "timeline",
      "featureGroups",
      "mediaGrid",
      "video",
    ]);
    expect(contentRegistry.projectSections.map(({ slug }) => slug)).toEqual([
      "mediaText",
      "mediaGrid",
      "video",
    ]);
  });

  it.each(templateNames)("enforces the order and counts for %s", (name) => {
    const slots = contentRegistry.templates[name];
    const blocks = slots.map((slot) =>
      typeof slot === "string" ? { blockType: slot } : slot,
    );
    expect(templateIssue(name, blocks)).toBeUndefined();
    expect(templateIssue(name, [...blocks, { blockType: "hero" }])).toContain(
      "expects this block order",
    );
    if (blocks.length)
      expect(templateIssue(name, blocks.slice(1))).toContain(
        "expects this block order",
      );
  });

  it("checks the source and mode of both home lists", () => {
    const blocks = contentRegistry.templates.home.map((slot) =>
      typeof slot === "string" ? { blockType: slot } : { ...slot },
    );
    const bad = blocks.map((block) =>
      "source" in block
        ? { ...block, mode: "chosen", source: "projects" }
        : block,
    );
    expect(templateIssue("home", bad)).toContain("contentList (posts, latest)");
  });

  it("keeps rich text on standard pages and requires text parts on fixed pages", () => {
    expect(
      pageIssue({ template: "standard", content: { en: { root: {} } } }),
    ).toBeUndefined();
    expect(
      pageIssue({ template: "contact", content: { en: { root: {} } } }),
    ).toContain("standard");
    const about = contentRegistry.templates.about.map((blockType) => ({
      blockType,
    }));
    expect(pageIssue({ template: "about", blocks: about })).toContain(
      "text part",
    );
  });
});

describe("block publication combinations", () => {
  it.each([
    ["hero", { image: 1 }, { image: 1, artworkKey: "shape" }],
    ["cardGrid", { items: [{ iconKey: "square" }] }, { items: [{}] }],
    [
      "mediaText",
      { textParts: [{ heading: fa("عنوان") }] },
      { textParts: [{ body: { en: "English" } }] },
    ],
    [
      "contentList",
      { source: "posts", mode: "latest", limit: 12 },
      { mode: "latest", limit: 2.5 },
    ],
    ["productCards", {}, {}],
    [
      "logoStrip",
      { items: [{ image: 1 }] },
      { items: [{ image: 1, artworkKey: "shape" }] },
    ],
    ["timeline", { years: [1999, 2000] }, { years: [1999, 1999] }],
    [
      "featureGroups",
      { groups: [{ category: 1, buttonLabel: fa("پیوند") }] },
      { groups: [{ category: 1 }] },
    ],
    [
      "mediaGrid",
      { layout: "pair", images: [{ image: 1 }, { image: 2 }] },
      { layout: "pair", images: [{ image: 1 }] },
    ],
    ["video", {}, { images: [{ image: 1 }], artworkKey: "shape" }],
  ] as const)(
    "%s applies its cross-field rules by locale",
    (blockType, valid, invalid) => {
      expect(blockIssues({ blockType, ...valid }, "fa")).toEqual([]);
      if (blockType !== "productCards")
        expect(blockIssues({ blockType, ...invalid }, "fa")).not.toEqual([]);
    },
  );

  it("rejects chosen items of the wrong collection and latest lists with items", () => {
    expect(
      blockIssues(
        {
          blockType: "contentList",
          source: "projects",
          mode: "chosen",
          items: [{ document: { relationTo: "posts", value: 1 } }],
        },
        "en",
      ),
    ).toEqual([{ path: "items.0.document", message: expect.any(String) }]);
    expect(
      blockIssues(
        {
          blockType: "contentList",
          mode: "latest",
          limit: 1,
          items: [{}],
        },
        "en",
      ),
    ).toEqual([{ path: "items", message: expect.any(String) }]);
  });
});

describe("website support checks", () => {
  const inventory = {
    ...installationSupport,
    templates: ["home"],
    blocks: ["hero"],
    artworkKeys: ["shape"],
    iconKeys: ["square"],
    styleKeys: ["light"],
    sitePaths: ["/index/"],
  };

  it.each([
    ["template", "home", "standard"],
    ["blockType", "hero", "video"],
    ["artworkKey", "shape", "Shape"],
    ["logoArtworkKey", "shape", "shapes"],
    ["iconKey", "square", "square-2"],
    ["styleKey", "light", "../light"],
    ["path", "/index/", "/index"],
  ])("checks %s exactly", (name, allowed, refused) => {
    expect(supportIssue(name, name, allowed, inventory)).toBeUndefined();
    expect(supportIssue(name, name, refused, inventory)).toEqual({
      path: name,
      message: expect.any(String),
    });
  });
});
