import { describe, expect, it } from "vitest";
import {
  SLUG_FORMAT,
  SLUG_NEEDED,
  SLUG_TOO_LONG,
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
