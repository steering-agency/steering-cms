import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { getTestPayload, rest } from "./helpers";

describe("media access", () => {
  let payload: Payload;
  let keyA: string;
  let mediaA: number;
  let mediaB: number;
  let fileUrl: string;

  beforeAll(async () => {
    payload = await getTestPayload();
    const suffix = Date.now();
    const siteA = await payload.create({
      collection: "sites",
      data: {
        name: "Media A",
        slug: `media-a-${suffix}`,
        locales: ["fa", "en"],
        defaultLocale: "en",
      },
      overrideAccess: true,
    });
    const siteB = await payload.create({
      collection: "sites",
      data: {
        name: "Media B",
        slug: `media-b-${suffix}`,
        locales: ["fa", "en"],
        defaultLocale: "en",
      },
      overrideAccess: true,
    });
    const tokenA = await payload.create({
      collection: "api-tokens",
      data: { name: "Media A token", site: siteA.id, enableAPIKey: true },
      overrideAccess: true,
    });
    keyA = String(tokenA.apiKey ?? "");

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );

    const createdA = await payload.create({
      collection: "media",
      locale: "en",
      data: { alt: "pixel", site: siteA.id },
      file: {
        data: png,
        mimetype: "image/png",
        name: `a-${suffix}.png`,
        size: png.length,
      },
      overrideAccess: true,
    });
    mediaA = createdA.id;
    fileUrl = String(createdA.url ?? `/api/media/file/${createdA.filename}`);

    mediaB = (
      await payload.create({
        collection: "media",
        locale: "en",
        data: { alt: "pixel-b", site: siteB.id },
        file: {
          data: png,
          mimetype: "image/png",
          name: `b-${suffix}.png`,
          size: png.length,
        },
        overrideAccess: true,
      })
    ).id;
  }, 120_000);

  it("rejects anonymous media record reads", async () => {
    expect((await rest("/api/media")).status).toBe(403);
    expect((await rest(`/api/media/${mediaA}`)).status).toBe(403);
  });

  it("serves a known file URL without a token", async () => {
    const response = await fetch(
      fileUrl.startsWith("http") ? fileUrl : `http://localhost:3000${fileUrl}`,
    );
    expect(response.status).toBe(200);
  });

  it("scopes token listing and blocks the other site's media id", async () => {
    const list = await rest("/api/media?limit=100", { apiKey: keyA });
    expect(list.status).toBe(200);
    const body = (await list.json()) as { docs: { id: number }[] };
    const ids = body.docs.map((doc) => doc.id);
    expect(ids).toContain(mediaA);
    expect(ids).not.toContain(mediaB);
    const other = await rest(`/api/media/${mediaB}`, { apiKey: keyA });
    expect([403, 404]).toContain(other.status);
  });
});
