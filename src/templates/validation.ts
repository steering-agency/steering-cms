import { contentRegistry, isTemplate } from "@/collections/extensions/content";
import { hasValue, items, object } from "@/content/values";

export function templateIssue(
  template: unknown,
  blocks: unknown,
): string | undefined {
  if (!isTemplate(template)) return "Choose a supported page template.";
  const expected = contentRegistry.templates[template];
  const actual = items(blocks).map(object);
  const matches =
    expected.length === actual.length &&
    expected.every((slot, index) => {
      const value = actual[index]!;
      if (typeof slot === "string") return value.blockType === slot;
      return (
        value.blockType === slot.blockType &&
        value.source === slot.source &&
        value.mode === slot.mode
      );
    });
  if (matches) return undefined;
  const describe = expected.map((slot) =>
    typeof slot === "string"
      ? slot
      : `${slot.blockType} (${slot.source}, ${slot.mode})`,
  );
  return `Template "${template}" expects this block order: ${describe.join(", ") || "no blocks"}.`;
}

/** Draft fields may be empty. The completed template is checked on publication. */
export function pageIssue(value: Record<string, unknown>): string | undefined {
  const issue = templateIssue(value.template, value.blocks);
  if (issue) return issue;
  if (value.template === "standard") return undefined;
  if (Object.values(object(value.content)).some(hasValue)) {
    return "Rich text is available on the standard template.";
  }
  if (
    items(value.blocks)
      .map(object)
      .some(
        (block) =>
          block.blockType === "mediaText" && !items(block.textParts).length,
      )
  ) {
    return "Each Media and text block in a fixed template needs a text part.";
  }
}
