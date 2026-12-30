/**
 * The editor half of keeping stored heading levels. Payload's heading feature
 * rewrites every level it does not offer, in a plugin; pages and posts use it
 * without one. The behaviour itself needs a browser.
 */
import { describe, expect, it } from "vitest";
import { HeadingFeatureClient } from "@payloadcms/richtext-lexical/client";
import { ArticleHeadingFeatureClient } from "@/fields/articleHeading.client";

type Built = {
  plugins?: unknown[];
  toolbarInline: { groups: { items: { key: string }[] }[] };
  slashMenu: { groups: { items: { key: string }[] }[] };
};

const build = ({ feature }: { feature?: unknown }) =>
  (typeof feature === "function"
    ? feature({ props: { featureKey: "heading", order: 1 } })
    : feature) as Built;

const levels = { enabledHeadingSizes: ["h2", "h3"] as ("h2" | "h3")[] };

describe("the headings of page and post bodies", () => {
  const ours = build(
    ArticleHeadingFeatureClient({ featureKey: "heading", order: 1 }),
  );

  it("run nothing that rewrites a level", () => {
    expect(ours.plugins).toEqual([]);
  });

  it("replace exactly the one plugin Payload's feature has", () => {
    const stock = build(
      HeadingFeatureClient({ ...levels, featureKey: "heading", order: 1 }),
    );
    // More than one would need a look at what else is being dropped.
    expect(stock.plugins).toHaveLength(1);
  });

  it("offer levels 2 and 3", () => {
    const keys = (groups: { items: { key: string }[] }[]) =>
      groups.flatMap((group) => group.items.map((item) => item.key));
    expect(keys(ours.toolbarInline.groups)).toEqual(["h2", "h3"]);
    expect(keys(ours.slashMenu.groups)).toEqual(["heading-2", "heading-3"]);
  });
});
