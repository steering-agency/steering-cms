import type { Block, CollectionSlug, Field } from "payload";
import {
  body,
  choice,
  identifier,
  media,
  platformLinks,
  publishRequired,
  rows,
  text,
} from "@/fields/contentModel";
import { button } from "@/fields/contentLink";

const heading = (required = true) => text("heading", 200, required);
const image = () => media("image", "image");
const artwork = () => identifier("artworkKey");
const icon = () => identifier("iconKey");
const images = (max: number, min = 0) =>
  rows("images", max, [media("image", "image", true)], min);
const textParts = () => rows("textParts", 6, [heading(false), body()]);
const imageSide = (defaultValue: "start" | "end") =>
  choice("imageSide", ["start", "end"], { defaultValue });

function block(slug: string, singular: string, fields: Field[]): Block {
  return { slug, labels: { singular, plural: singular }, fields };
}

export const hero = block("hero", "Hero", [
  text("title", 200, true),
  image(),
  artwork(),
  text("note", 200),
]);

export const cardGrid = block("cardGrid", "Card grid", [
  heading(),
  rows("items", 8, [text("title", 200, true), image(), icon()], 1),
  button(),
]);

export const mediaText = block("mediaText", "Media and text", [
  textParts(),
  images(24),
  artwork(),
  imageSide("end"),
  platformLinks(4),
  button(),
]);

export const contentList = block("contentList", "Content list", [
  heading(),
  choice("source", ["projects", "posts"]),
  choice("mode", ["chosen", "latest"]),
  rows("items", 12, [
    {
      name: "document",
      type: "relationship",
      relationTo: ["projects", "posts"],
      custom: publishRequired,
    },
    text("title", 200),
    text("description", 300),
  ]),
  { name: "limit", type: "number", min: 1, max: 12 },
  button(),
]);

export const productCards = block("productCards", "Product cards", [
  heading(false),
  rows(
    "items",
    8,
    [
      text("name", 100, true),
      text("tagline", 300, true),
      identifier("styleKey", true),
      button(),
    ],
    1,
  ),
  button(),
]);

export const logoStrip = block("logoStrip", "Logo strip", [
  heading(),
  rows("items", 40, [text("name", 100, true, false), image(), artwork()], 1),
]);

export const timeline = block("timeline", "Timeline", [
  heading(),
  {
    name: "years",
    type: "number",
    hasMany: true,
    maxRows: 60,
    min: 1900,
    max: 2200,
    custom: { publishMinRows: 1 },
  },
  rows("entries", 12, [text("title", 200, true), body(), artwork()], 1),
]);

export const featureGroups = block("featureGroups", "Feature groups", [
  rows(
    "groups",
    8,
    [
      text("name", 200, true),
      text("subtitle", 300),
      body(),
      icon(),
      rows("items", 6, [text("title", 200, true), image(), artwork()]),
      {
        name: "category",
        type: "relationship",
        relationTo: "categories" as CollectionSlug,
      },
      text("buttonLabel", 80),
    ],
    1,
  ),
]);

export const mediaGrid = block("mediaGrid", "Media grid", [
  choice("layout", ["single", "pair", "grid"]),
  images(24, 1),
]);

export const video = block("video", "Video", [
  media("video", "video", true),
  media("poster", "image"),
  body("transcript", 100_000),
  textParts(),
  images(1),
  artwork(),
  imageSide("start"),
]);
