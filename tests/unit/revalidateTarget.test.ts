import { afterEach, describe, expect, it, vi } from "vitest";
import { revalidateSiteTask } from "@/jobs/revalidateSite.task";

const site = vi.hoisted(() => ({ revalidateUrl: "" }));

vi.mock("@/env", () => ({
  env: { NODE_ENV: "production", WEBHOOK_TIMEOUT_MS: 100 },
}));
vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "10.0.0.8" }],
}));
vi.mock("@/lib/siteSecrets", () => ({
  getSiteSecrets: async () => ({
    slug: "a",
    active: true,
    revalidateUrl: site.revalidateUrl,
    revalidateSecret: "s",
  }),
}));

describe("revalidation delivery target", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    "https://169.254.169.254/latest",
    "https://internal.example.com/hook",
  ])("never sends to %s", async (url) => {
    site.revalidateUrl = url;
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const handler = revalidateSiteTask.handler as (
      args: unknown,
    ) => Promise<unknown>;

    await expect(
      handler({
        input: { siteId: 1, collection: "pages", event: "publish" },
        req: { payload: { logger: { error: vi.fn() } } },
        job: {},
      }),
    ).rejects.toThrow("policy");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
