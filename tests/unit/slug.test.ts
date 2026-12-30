import { describe, expect, it } from "vitest";
import {
  SLUG_FORMAT,
  SLUG_NEEDED,
  SLUG_TOO_LONG,
  planSlugs,
  sharedSlug,
  slugFromTitle,
  slugProblem,
} from "@/fields/slug";

describe("slug from a title", () => {
  it("is made only from a title with Latin letters", () => {
    expect(slugFromTitle("About Us")).toBe("about-us");
    expect(slugFromTitle("Café Münster")).toBe("cafe-munster");
    expect(slugFromTitle("پروژه Alpha 2")).toBe("alpha-2");
    for (const title of ["درباره ما", "سال 2024", "2024", "—", "", undefined]) {
      expect(slugFromTitle(title), String(title)).toBe("");
    }
  });

  it("is at most 100 characters, with no hyphen at the cut", () => {
    const slug = slugFromTitle(`${"a".repeat(99)} b`);
    expect(slug).toBe("a".repeat(99));
  });
});

describe("slug rules", () => {
  it("names what is wrong", () => {
    expect(slugProblem("")).toBe(SLUG_NEEDED);
    expect(slugProblem("A b")).toBe(SLUG_FORMAT);
    expect(slugProblem("a".repeat(101))).toBe(SLUG_TOO_LONG);
    expect(slugProblem("a".repeat(100))).toBeNull();
  });
});

describe("the slug all languages share", () => {
  const share = (incoming: unknown, existing: object, locale: string) =>
    sharedSlug({ incoming, existing, locale, defaultLocale: "fa" });

  it("is the default language's", () => {
    expect(share("new", { fa: "old", en: "other" }, "fa")).toBe("new");
    expect(share("new", { fa: "old" }, "en")).toBe("old");
    expect(share({ fa: "a", en: "b" }, {}, "all")).toBe("a");
    expect(share({ en: "b" }, { fa: "old" }, "all")).toBe("old");
  });

  it("comes from the other language only while the default has none", () => {
    expect(share("new", {}, "en")).toBe("new");
    expect(share(undefined, { en: "only" }, "fa")).toBe("only");
  });

  it("is not restored into an emptied default field", () => {
    expect(share("", { fa: "old" }, "fa")).toBe("");
  });
});

describe("the slugs a save stores", () => {
  const own = { fa: "a", en: "b" };
  const plan = (save: Partial<Parameters<typeof planSlugs>[0]>) =>
    planSlugs({
      incoming: undefined,
      stated: undefined,
      latest: own,
      published: own,
      locale: "fa",
      defaultLocale: "fa",
      update: true,
      publishing: true,
      restoring: false,
      ...save,
    });
  const refused = { refusal: expect.stringContaining("fa: a, en: b") };

  it("keeps two addresses a save does not change", () => {
    expect(plan({})).toEqual({ slugs: own });
    expect(plan({ incoming: "a" })).toEqual({ slugs: own });
    expect(plan({ incoming: "b", locale: "en" })).toEqual({ slugs: own });
    // Merged stored values are not a statement about them.
    expect(plan({ incoming: own, locale: "all" })).toEqual({ slugs: own });
  });

  it("changes them only for one slug stated for every language", () => {
    expect(plan({ incoming: "c" })).toEqual(refused);
    const one = { fa: "c", en: "c" };
    const save = { incoming: one, locale: "all" };
    expect(plan({ ...save, stated: one })).toEqual({ slugs: one });
    expect(plan({ ...save, stated: { fa: "c" } })).toEqual(refused);
    expect(plan({ ...save, stated: one, publishing: false })).toEqual(refused);
  });

  it("publishes no version that would move one of them", () => {
    const one = { fa: "c", en: "c" };
    expect(plan({ latest: one, incoming: "c" })).toEqual(refused);
    expect(plan({ latest: one, incoming: one, locale: "all" })).toEqual(
      refused,
    );
    expect(plan({ published: { fa: "c", en: "c" } })).toEqual(refused);
    expect(plan({ latest: one, incoming: "c", publishing: false })).toEqual({
      slugs: one,
    });
  });

  it("brings a restored version back as it was", () => {
    expect(plan({ restoring: true, publishing: false })).toEqual({
      slugs: own,
    });
    expect(plan({ restoring: true, latest: { fa: "a" } })).toEqual({
      slugs: { fa: "a", en: "a" },
    });
  });
});
