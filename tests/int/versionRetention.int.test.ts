/** The published version stays in history, however much is saved after it. */
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import {
  VERSIONED,
  contentData,
  createSite,
  createUser,
  liveRows,
  publishedFields,
  send,
  versionsOf,
} from "./fixtures";
import { getTestPayload } from "./helpers";

const LATER = 55;

describe("version history", () => {
  let payload: Payload;
  let site: number;
  let token: string;

  beforeAll(async () => {
    payload = await getTestPayload();
    site = await createSite(payload, "retention", "en");
    token = (await createUser(payload, "retention", "super-admin")).token;
  });

  for (const collection of VERSIONED) {
    it(`keeps the published ${collection} version past ${LATER} later saves and restores`, async () => {
      const value = `keep-${collection}-${Date.now()}`;
      const created = await send(
        "POST",
        `/api/${collection}?locale=en`,
        { token },
        contentData(value, site, {
          ...(await publishedFields(payload, collection, site)),
          _status: "published",
        }),
      );
      expect(created.status, created.message).toBe(201);
      const id = created.doc!.id;
      const [live] = await versionsOf(payload, collection, id);
      expect(live!.version._status).toBe("published");

      for (let i = 0; i < LATER; i += 1) {
        await payload.update({
          collection,
          id,
          locale: "en",
          draft: true,
          data: { title: `draft ${i}` },
        });
      }
      let versions = await versionsOf(payload, collection, id);
      expect(versions.length).toBeLessThanOrEqual(50);
      expect(versions.map((v) => v.id)).toContain(live!.id);

      // Restores count towards the limit too.
      for (let i = 0; i < LATER; i += 1) {
        const restored = await send(
          "POST",
          `/api/${collection}/versions/${versions.at(-1)!.id}?locale=en`,
          { token },
        );
        expect(restored.status, restored.message).toBe(200);
        versions = await versionsOf(payload, collection, id);
      }
      expect(versions.length).toBeLessThanOrEqual(50);
      expect(versions.filter((v) => v.version._status === "published")).toEqual(
        [expect.objectContaining({ id: live!.id })],
      );

      // And it can still be brought back, as a draft.
      const before = await liveRows(payload, collection, id);
      const restored = await send(
        "POST",
        `/api/${collection}/versions/${live!.id}?locale=en`,
        { token },
      );
      expect(restored.status, restored.message).toBe(200);
      expect(restored.body.title).toBe(value);
      expect(await liveRows(payload, collection, id)).toBe(before);

      // A newer publication takes over the protection.
      await payload.update({
        collection,
        id,
        locale: "en",
        data: { title: "published again", _status: "published" },
      });
      for (let i = 0; i < LATER; i += 1) {
        await payload.update({
          collection,
          id,
          locale: "en",
          draft: true,
          data: { title: `after ${i}` },
        });
      }
      versions = await versionsOf(payload, collection, id);
      expect(versions.length).toBeLessThanOrEqual(50);
      expect(versions.map((v) => v.id)).not.toContain(live!.id);
      expect(
        versions
          .filter((v) => v.version._status === "published")
          .map((v) => v.version.title!.en),
      ).toEqual(["published again"]);

      await payload.delete({ collection, id });
      expect(await versionsOf(payload, collection, id)).toEqual([]);
    }, 240_000);
  }
});
