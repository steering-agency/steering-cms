/**
 * Keys of the extension modules shipped in this repo. Kept in its own file so
 * `env.ts` can validate `CMS_EXTENSIONS` without importing collection configs.
 */
export const EXTENSION_KEYS = ["projects"] as const;
export type ExtensionKey = (typeof EXTENSION_KEYS)[number];
