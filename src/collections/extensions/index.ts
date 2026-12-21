import type { Access, CollectionConfig } from "payload";
import { EXTENSION_KEYS } from "./keys";
import { Projects } from "./projects/Projects";

/**
 * Extension modules: ONLY generic, reusable modules that are useful to more
 * than one client. No client names or client business rules in fields,
 * labels or hooks. Client-specific / proprietary models never belong here.
 */
export type ExtensionModule = {
  key: (typeof EXTENSION_KEYS)[number];
  collections: CollectionConfig[];
};

export const extensionRegistry: ExtensionModule[] = [
  { key: "projects", collections: [Projects] },
];

const deny: Access = () => false;

/**
 * Disabled extensions stay registered (one schema, one image, one migration
 * set) but are hidden in the admin and deny every operation.
 */
export function applyExtensionFlag(
  collection: CollectionConfig,
  enabled: boolean,
): CollectionConfig {
  if (enabled) return collection;
  return {
    ...collection,
    admin: { ...collection.admin, hidden: true },
    access: {
      ...collection.access,
      create: deny,
      read: deny,
      update: deny,
      delete: deny,
      readVersions: deny,
    },
  };
}

export function buildExtensionCollections(
  enabledKeys: readonly string[],
): CollectionConfig[] {
  return extensionRegistry.flatMap((module) =>
    module.collections.map((collection) =>
      applyExtensionFlag(collection, enabledKeys.includes(module.key)),
    ),
  );
}
