/**
 * Which backup sets may be deleted. Kept are: the newest verified set of each
 * of the last 14 days that have one, every set of the last 48 hours, the newest
 * set of all, and each upgrade's set until a later upgrade is confirmed to have
 * succeeded. A set that does not verify is never deleted: a person looks at it.
 */
import type { Label } from "./manifest";

export const DAILY_SETS = 14;
export const KEEP_ALL_HOURS = 48;
/** Older than this, the newest off-host set counts as missing. */
export const STALE_HOURS = 13;

export type ListedSet = {
  name: string;
  takenAt: string;
  label: Label;
  verified: boolean;
};

const HOUR_MS = 3_600_000;

export function setsToDelete(
  sets: readonly ListedSet[],
  /** Names of upgrade sets whose upgrade succeeded. */
  confirmedUpgrades: readonly string[],
  now: Date,
): string[] {
  const newestFirst = sets
    .filter((set) => set.verified)
    .sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt));
  const kept = new Set<string>(newestFirst.slice(0, 1).map((set) => set.name));

  const days = new Set<string>();
  for (const set of newestFirst) {
    const day = new Date(set.takenAt).toISOString().slice(0, 10);
    if (!days.has(day) && days.size < DAILY_SETS) {
      days.add(day);
      kept.add(set.name);
    }
    if (now.getTime() - Date.parse(set.takenAt) < KEEP_ALL_HOURS * HOUR_MS) {
      kept.add(set.name);
    }
  }

  // Newest first: a confirmation releases only the upgrade sets older than it.
  let laterUpgradeSucceeded = false;
  for (const set of newestFirst) {
    if (set.label !== "upgrade") continue;
    if (!laterUpgradeSucceeded) kept.add(set.name);
    if (confirmedUpgrades.includes(set.name)) laterUpgradeSucceeded = true;
  }

  return newestFirst
    .filter((set) => !kept.has(set.name))
    .map((set) => set.name);
}
