import { hasValue, items, object, type ContentData } from "@/content/values";
import type { LocaleCode } from "@/lib/locales";

const exclusive = (a: unknown, b: unknown) => hasValue(a) !== hasValue(b);
const conflicting = (a: unknown, b: unknown) => hasValue(a) && hasValue(b);

export type ContentIssue = { path: string; message: string };

export function blockIssues(
  block: ContentData,
  locale: LocaleCode,
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const require = (condition: boolean, path: string, message: string) => {
    if (!condition) issues.push({ path, message });
  };
  const { image, artworkKey } = block;
  const labels = (value: unknown) => hasValue(object(value)[locale]);

  for (const [index, value] of items(block.textParts).entries()) {
    const part = object(value);
    require(labels(part.heading) ||
      labels(part.body), `textParts.${index}`, "Add a heading or body.");
  }

  switch (block.blockType) {
    case "hero":
      require(exclusive(
        image,
        artworkKey,
      ), "image", "Choose one image or artwork key.");
      break;
    case "cardGrid":
    case "logoStrip":
      for (const [index, value] of items(block.items).entries()) {
        const entry = object(value);
        const logo = block.blockType === "logoStrip";
        require(logo
          ? exclusive(entry.image, entry.artworkKey)
          : hasValue(entry.image) ||
              hasValue(entry.iconKey), `items.${index}.image`, logo
          ? "Choose one image or artwork key."
          : "Choose an image or icon key.");
      }
      break;
    case "mediaText":
      require(hasValue(block.textParts) ||
        hasValue(block.images) ||
        hasValue(
          artworkKey,
        ), "textParts", "Add text, images or an artwork key.");
      require(!conflicting(
        block.images,
        artworkKey,
      ), "images", "Choose images or an artwork key.");
      break;
    case "video":
      require(!conflicting(
        block.images,
        artworkKey,
      ), "images", "Choose an image or an artwork key.");
      break;
    case "contentList":
      if (block.mode === "chosen") {
        require(items(block.items).length >
          0, "items", "Choose at least one document.");
        require(!hasValue(
          block.limit,
        ), "limit", "Only latest content uses a limit.");
        for (const [index, value] of items(block.items).entries()) {
          const reference = object(object(value).document);
          require(reference.relationTo ===
            block.source, `items.${index}.document`, "Choose a document from the selected source.");
        }
      } else if (block.mode === "latest") {
        require(!items(block.items)
          .length, "items", "Only chosen content uses items.");
        require(Number.isInteger(block.limit) &&
          Number(block.limit) >= 1 &&
          Number(block.limit) <=
            12, "limit", "Choose a whole-number limit from 1 to 12.");
      }
      break;
    case "timeline": {
      const years = items(block.years);
      require(years.every(
        (year) =>
          Number.isInteger(year) &&
          Number(year) >= 1900 &&
          Number(year) <= 2200,
      ) &&
        new Set(years).size ===
          years.length, "years", "Use unique whole years from 1900 to 2200.");
      break;
    }
    case "featureGroups":
      for (const [index, value] of items(block.groups).entries()) {
        const group = object(value);
        require(hasValue(group.category) ===
          labels(
            group.buttonLabel,
          ), `groups.${index}.buttonLabel`, "Set a category and a button label together.");
        for (const [itemIndex, value] of items(group.items).entries()) {
          const entry = object(value);
          require(exclusive(
            entry.image,
            entry.artworkKey,
          ), `groups.${index}.items.${itemIndex}.image`, "Choose one image or artwork key.");
        }
      }
      break;
    case "mediaGrid": {
      const count = items(block.images).length;
      const valid =
        block.layout === "single"
          ? count === 1
          : block.layout === "pair"
            ? count === 2
            : block.layout === "grid" && count >= 3 && count <= 24;
      require(valid, "images", "Use one image for a single layout, two for a pair, or three to 24 for a grid.");
      break;
    }
  }
  return issues;
}
