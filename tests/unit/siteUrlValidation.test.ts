import { describe, expect, it } from "vitest";
import { validateOutboundUrl } from "@/lib/urlPolicy";

describe("outbound URL policy", () => {
  it("rejects http:// in production", () => {
    const result = validateOutboundUrl("http://example.com/revalidate", {
      production: true,
    });
    expect(result.ok).toBe(false);
  });

  it("allows http:// in development", () => {
    const result = validateOutboundUrl("http://localhost:3001/revalidate", {
      production: false,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects URLs with credentials", () => {
    const result = validateOutboundUrl("https://user:pass@example.com/hook", {
      production: true,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects URLs with a fragment", () => {
    const result = validateOutboundUrl("https://example.com/hook#frag", {
      production: true,
    });
    expect(result.ok).toBe(false);
  });
});
