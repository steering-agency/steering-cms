import {
  cardGrid,
  contentList,
  featureGroups,
  hero,
  logoStrip,
  mediaGrid,
  mediaText,
  productCards,
  timeline,
  video,
} from "@/blocks/catalog";

type Slot =
  | string
  | {
      blockType: "contentList";
      source: "projects" | "posts";
      mode: "chosen" | "latest";
    };

/** The installation's registration point for page templates and reusable blocks. */
export const contentRegistry = {
  blocks: [
    hero,
    cardGrid,
    mediaText,
    contentList,
    productCards,
    logoStrip,
    timeline,
    featureGroups,
    mediaGrid,
    video,
  ],
  templates: {
    standard: [],
    home: [
      "hero",
      "cardGrid",
      { blockType: "contentList", source: "projects", mode: "chosen" },
      "productCards",
      "logoStrip",
      "mediaText",
      { blockType: "contentList", source: "posts", mode: "latest" },
    ],
    about: ["hero", "mediaText", "mediaText", "timeline", "mediaText"],
    services: ["featureGroups"],
    products: ["productCards"],
    contact: [],
  } as const satisfies Record<string, readonly Slot[]>,
  projectSections: [mediaText, mediaGrid, video],
};

export type TemplateName = keyof typeof contentRegistry.templates;

export const templateNames = Object.keys(
  contentRegistry.templates,
) as TemplateName[];

export function isTemplate(value: unknown): value is TemplateName {
  return (
    typeof value === "string" && Object.hasOwn(contentRegistry.templates, value)
  );
}
