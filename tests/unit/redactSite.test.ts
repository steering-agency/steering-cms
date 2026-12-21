import { describe, expect, it } from "vitest";
import { stripRestrictedSiteFields } from "@/lib/redactSite";

describe("stripRestrictedSiteFields", () => {
  it("removes restricted keys at any nesting depth", () => {
    const input = {
      id: 1,
      site: {
        name: "A",
        revalidateUrl: "https://a.example/hook",
        nested: {
          previewSecret: "secret-a",
          items: [
            {
              previewUrl: "https://a.example",
              revalidateSecret: "secret-b",
              slug: "about",
            },
          ],
        },
      },
    };

    const stripped = stripRestrictedSiteFields(input);
    const dumped = JSON.stringify(stripped);
    expect(dumped).not.toContain("revalidateUrl");
    expect(dumped).not.toContain("revalidateSecret");
    expect(dumped).not.toContain("previewUrl");
    expect(dumped).not.toContain("previewSecret");
    expect(stripped.site.name).toBe("A");
    expect(stripped.site.nested.items[0]?.slug).toBe("about");
  });
});
