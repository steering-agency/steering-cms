import { describe, expect, it } from "vitest";
import { setsToDelete, type ListedSet } from "@/ops/lib/retention";

const NOW = new Date("2026-06-30T12:00:00Z");

const set = (hoursAgo: number, extra: Partial<ListedSet> = {}): ListedSet => ({
  name: `h${hoursAgo}`,
  takenAt: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
  label: "scheduled",
  verified: true,
  ...extra,
});

/** A set every twelve hours for thirty days, at noon and midnight. */
const month = Array.from({ length: 60 }, (_, index) => set(index * 12));

const kept = (sets: ListedSet[], confirmed: string[] = []) => {
  const gone = new Set(setsToDelete(sets, confirmed, NOW));
  return sets.filter((s) => !gone.has(s.name)).map((s) => s.name);
};

describe("retention", () => {
  it("keeps the last 48 hours and the newest set of each of 14 days", () => {
    const names = kept(month);
    for (const recent of ["h0", "h12", "h24", "h36"]) {
      expect(names).toContain(recent);
    }
    // Noon of each day is the newest of that day.
    for (let day = 0; day < 14; day += 1) {
      expect(names).toContain(`h${day * 24}`);
    }
    expect(names).not.toContain("h60");
    expect(names).not.toContain(`h${14 * 24}`);
    expect(names).toHaveLength(14 + 2);
  });

  it("counts days that have a set, so a pause deletes nothing extra", () => {
    const old = [1000, 1024, 1048].map((hours) => set(hours));
    expect(kept(old)).toEqual(["h1000", "h1024", "h1048"]);
  });

  it("always keeps the newest verified set", () => {
    expect(kept([set(5000)])).toEqual(["h5000"]);
  });

  it("never deletes a set that does not verify", () => {
    const damaged = set(700, { name: "damaged", verified: false });
    expect(kept([...month, damaged])).toContain("damaged");
  });

  it("does not let a set that does not verify stand for its day", () => {
    const sets = [set(120, { verified: false }), set(132)];
    expect(setsToDelete(sets, [], NOW)).toEqual([]);
  });

  it("keeps an upgrade's set until a later upgrade is confirmed", () => {
    const first = set(900, { name: "first", label: "upgrade" });
    const second = set(600, { name: "second", label: "upgrade" });
    const sets = [...month, first, second];
    expect(kept(sets)).toEqual(expect.arrayContaining(["first", "second"]));
    // The upgrade after `first` succeeded: `first` itself is still needed.
    expect(kept(sets, ["first"])).toEqual(
      expect.arrayContaining(["first", "second"]),
    );
    const after = kept(sets, ["first", "second"]);
    expect(after).toContain("second");
    expect(after).not.toContain("first");
  });
});
