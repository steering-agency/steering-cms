import { extractID } from "@/lib/extractID";
import type { AccessUser } from "./roles";

export function userSiteIds(user: AccessUser): (number | string)[] {
  const ids: (number | string)[] = [];
  for (const row of user?.sites ?? []) {
    const id = extractID(row?.site);
    if (id !== null) ids.push(id);
  }
  return ids;
}

export function tokenSiteId(user: AccessUser): number | string | null {
  return extractID(user?.site);
}
