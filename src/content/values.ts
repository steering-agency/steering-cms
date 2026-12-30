export type ContentData = Record<string, unknown>;

export function object(value: unknown): ContentData {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as ContentData)
    : {};
}

export const items = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

export function hasValue(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}
