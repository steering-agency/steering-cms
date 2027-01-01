import {
  contentRegistry,
  templateNames,
} from "@/collections/extensions/content";
import { isIdentifier } from "@/fields/contentModel";
import type { ContentIssue } from "@/blocks/validation";

export type WebsiteSupport = {
  templates: readonly string[];
  blocks: readonly string[];
  styleKeys: readonly string[];
  iconKeys: readonly string[];
  artworkKeys: readonly string[];
  sitePaths: readonly string[];
  limits: {
    menuLevels: number;
    footerColumns: number;
    menuLinks: number;
    footerLinks: number;
  };
};

export const installationSupport: WebsiteSupport = {
  templates: templateNames,
  blocks: contentRegistry.blocks.map(({ slug }) => slug),
  styleKeys: [],
  iconKeys: [],
  artworkKeys: [],
  sitePaths: [],
  limits: { menuLevels: 1, footerColumns: 1, menuLinks: 8, footerLinks: 8 },
};

const identifierFields = {
  styleKey: "styleKeys",
  iconKey: "iconKeys",
  artworkKey: "artworkKeys",
  logoArtworkKey: "artworkKeys",
} as const;

function supportedList(
  name: string,
): keyof typeof identifierFields | undefined {
  return Object.hasOwn(identifierFields, name)
    ? (name as keyof typeof identifierFields)
    : undefined;
}

/** Checks a value from an inventory provided by the installation. */
export function supportIssue(
  name: string,
  path: string,
  value: unknown,
  support?: WebsiteSupport,
): ContentIssue | undefined {
  const key = supportedList(name);
  if (key) {
    if (value == null || value === "") return undefined;
    if (!isIdentifier(value))
      return { path, message: "Use a valid lowercase identifier." };
    if (support && !support[identifierFields[key]].includes(value)) {
      return { path, message: `The website does not support "${value}".` };
    }
    return undefined;
  }
  const list =
    name === "template"
      ? support?.templates
      : name === "blockType"
        ? support?.blocks
        : name === "path"
          ? support?.sitePaths
          : undefined;
  if (
    list &&
    typeof value === "string" &&
    value !== "" &&
    !list.includes(value)
  ) {
    return { path, message: `The website does not support "${value}".` };
  }
}
