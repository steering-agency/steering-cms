import { describe, expect, it } from "vitest";
import {
  checkResolvedTarget,
  isBlockedAddress,
  validateOutboundUrl,
} from "@/lib/urlPolicy";

const production = { production: true };
const development = { production: false };

describe("SSRF guard: literal hosts", () => {
  it.each([
    "127.0.0.1",
    "127.1",
    "2130706433",
    "0.0.0.0",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.1",
    "169.254.169.254",
    "100.100.100.200",
    "localhost",
    "LOCALHOST.",
    "api.localhost",
    "[::1]",
    "[::]",
    "[fc00::1]",
    "[fd12:3456::1]",
    "[fe80::1]",
    "[::ffff:127.0.0.1]",
    "[::ffff:169.254.169.254]",
  ])("rejects %s in production", (host) => {
    expect(validateOutboundUrl(`https://${host}/hook`, production).ok).toBe(
      false,
    );
  });

  it.each(["example.com", "93.184.216.34", "172.32.0.1", "[2606:4700::1111]"])(
    "allows public host %s",
    (host) => {
      expect(validateOutboundUrl(`https://${host}/hook`, production).ok).toBe(
        true,
      );
    },
  );

  it("allows localhost in development but never link-local", () => {
    expect(validateOutboundUrl("http://127.0.0.1:3999", development).ok).toBe(
      true,
    );
    expect(validateOutboundUrl("http://169.254.169.254/", development).ok).toBe(
      false,
    );
  });

  it("treats a non-IP string as blocked", () => {
    expect(isBlockedAddress("not-an-ip", development)).toBe(true);
  });
});

describe("SSRF guard: resolved addresses", () => {
  const url = new URL("https://hooks.example.com/x");
  const resolves =
    (...addresses: string[]) =>
    async () =>
      addresses.map((address) => ({ address }));

  it("rejects when any resolved address is private", async () => {
    const result = await checkResolvedTarget(
      url,
      production,
      resolves("93.184.216.34", "10.0.0.1"),
    );
    expect(result.ok).toBe(false);
  });

  it("rejects an empty answer", async () => {
    expect((await checkResolvedTarget(url, production, resolves())).ok).toBe(
      false,
    );
  });

  it("allows a public answer", async () => {
    const result = await checkResolvedTarget(
      url,
      production,
      resolves("93.184.216.34"),
    );
    expect(result.ok).toBe(true);
  });
});
