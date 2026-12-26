import { describe, expect, it } from "vitest";
import {
  MIN_RECOVERY_MS,
  mostCautious,
  recoveryLimitMs,
} from "@/jobs/maintenance";
import { DNS_LOOKUP_TIMEOUT_MS } from "@/lib/urlPolicy";

const MINUTE = 60_000;

describe("recovery limit", () => {
  it("is never under 15 minutes", () => {
    expect(MIN_RECOVERY_MS).toBe(15 * MINUTE);
    for (const timeout of [1, 5000, 60_000, 2 * MINUTE]) {
      expect(recoveryLimitMs(timeout)).toBe(15 * MINUTE);
    }
  });

  it("stays well beyond the longest delivery, however long that is", () => {
    for (const timeout of [
      5000,
      5 * MINUTE,
      15 * MINUTE,
      60 * MINUTE,
      24 * 60 * MINUTE,
    ]) {
      const longest = DNS_LOOKUP_TIMEOUT_MS + timeout;
      expect(recoveryLimitMs(timeout)).toBeGreaterThanOrEqual(
        longest + 10 * MINUTE,
      );
      expect(recoveryLimitMs(timeout)).toBeGreaterThanOrEqual(2 * longest);
    }
  });
});

describe("job settings", () => {
  const own = {
    webhookTimeoutMs: 5000,
    keepSucceededDays: 30,
    keepFailedDays: 90,
  };

  it("takes the longer of each value", () => {
    expect(
      mostCautious(own, {
        webhookTimeoutMs: 3_600_000,
        keepSucceededDays: 7,
        keepFailedDays: 365,
      }),
    ).toEqual({
      webhookTimeoutMs: 3_600_000,
      keepSucceededDays: 30,
      keepFailedDays: 365,
    });
  });

  it("ignores a missing or unreadable record", () => {
    for (const recorded of [
      null,
      undefined,
      {},
      "x",
      { keepFailedDays: "9" },
    ]) {
      expect(mostCautious(own, recorded)).toEqual(own);
    }
  });
});
