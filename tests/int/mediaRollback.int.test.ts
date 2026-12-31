import { createHash, randomUUID } from "node:crypto";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env";
import { configuredStore } from "@/ops/lib/mediaStore";
import type { Media } from "@/payload-types";
import { createApiKey, createUser, send } from "./fixtures";
import { getTestPayload, rest } from "./helpers";

const digest = (bytes: ArrayBuffer) =>
  createHash("sha256").update(Buffer.from(bytes)).digest("hex");

async function image(background: string) {
  return sharp({
    create: { width: 1280, height: 720, channels: 3, background },
  })
    .png()
    .toBuffer();
}

const upload = (name: string, data: Buffer) => ({
  name,
  data,
  size: data.length,
  mimetype: "image/png",
});

describe("media storage on publication and rollback", () => {
  let payload: Payload;
  let site: number;
  let admin: { token: string };
  let website: { apiKey: string };
  let originalBytes: Buffer;
  let replacementBytes: Buffer;
  const store = configuredStore(env);
  const siteName = `media-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    payload = await getTestPayload();
    const tenant = await payload.create({
      collection: "sites",
      data: {
        name: siteName,
        slug: siteName,
        locales: ["en", "fa"],
        defaultLocale: "en",
      },
    });
    site = tenant.id;
    admin = await createUser(payload, siteName, "site-admin", [site]);
    website = { apiKey: await createApiKey(payload, site) };
    [originalBytes, replacementBytes] = await Promise.all([
      image("#32415e"),
      image("#d39754"),
    ]);
  });

  const keys = async (name: string) =>
    (await store.list())
      .filter((key) => key.split("/").at(-1)!.startsWith(name))
      .sort();

  const record = (id: number) =>
    payload.findByID({
      collection: "media",
      id,
      locale: "all",
      depth: 0,
      showHiddenFields: true,
    });

  async function visibleFiles(doc: Media) {
    const paths = [
      doc.url,
      ...Object.values(doc.sizes ?? {}).map((size) => size?.url),
    ].filter((value): value is string => Boolean(value));
    expect(paths.length).toBeGreaterThan(1);
    return Promise.all(
      paths.map(async (url) => {
        const { pathname } = new URL(url, env.CMS_PUBLIC_URL);
        const response = await rest(pathname);
        expect(response.status, pathname).toBe(200);
        return [pathname, digest(await response.arrayBuffer())];
      }),
    );
  }

  async function create(name: string, bilingual = false) {
    const doc = await payload.create({
      collection: "media",
      locale: "en",
      data: { alt: "Published image", site },
      file: upload(`${name}.png`, originalBytes),
    });
    if (bilingual) {
      const approval = await send(
        "PATCH",
        `/api/media/${doc.id}?locale=fa`,
        admin,
        {
          alt: "تصویر منتشرشده",
          languages: ["en", "fa"],
          confirmLanguages: ["fa"],
        },
      );
      expect(approval.status, approval.message).toBe(200);
    }
    return record(doc.id);
  }

  async function useOnPage(doc: Media, slug: string) {
    const result = await send("POST", "/api/pages?locale=en", admin, {
      title: "Published page",
      slug,
      site,
      _status: "published",
      seo: { ogImage: doc.id },
    });
    expect(result.status, result.message).toBe(201);
    return result.doc!.id;
  }

  function replace(doc: Media, filename: string, data: object) {
    const form = new FormData();
    form.set("_payload", JSON.stringify(data));
    form.set(
      "file",
      new Blob([new Uint8Array(replacementBytes)], { type: "image/png" }),
      filename,
    );
    return rest(`/api/media/${doc.id}?locale=fa`, {
      method: "PATCH",
      token: admin.token,
      body: form,
    });
  }

  it("keeps the record, URL and bytes of a refused multipart replacement", async () => {
    const name = `${siteName}-refused`;
    const doc = await create(name, true);
    const page = await useOnPage(doc, `${name}-page`);
    const files = await visibleFiles(doc);
    expect((await rest(`/api/media/${doc.id}?depth=0`)).status).toBe(403);
    const existing = await keys(name);

    const denied = await replace(doc, `${name}-replacement.png`, {
      alt: "ویرایش تأییدنشده",
    });
    expect(denied.status).toBe(400);
    expect(JSON.stringify(await denied.json())).toMatch(/approve.*persian/i);
    expect(await record(doc.id)).toEqual(doc);
    expect(await visibleFiles(doc)).toEqual(files);
    expect(await keys(name)).toEqual(existing);

    const published = await send(
      "GET",
      `/api/pages/${page}?locale=en&depth=0`,
      website,
    );
    expect(published.body.seo).toMatchObject({ ogImage: doc.id });
  });

  it("publishes an approved replacement with the new bytes and retires the old files", async () => {
    const name = `${siteName}-accepted`;
    const doc = await create(name, true);
    const existing = await keys(name);
    const accepted = await replace(doc, doc.filename!, {
      alt: "تصویر جایگزین",
      confirmLanguages: ["fa"],
    });
    expect(accepted.status, await accepted.text()).toBe(200);
    const current = await record(doc.id);
    expect(current).toMatchObject({
      id: doc.id,
      site,
      alt: { fa: "تصویر جایگزین" },
    });
    const files = await visibleFiles(current);
    expect(files[0]![1]).toBe(digest(new Uint8Array(replacementBytes).buffer));
    expect((await keys(name)).filter((key) => existing.includes(key))).toEqual(
      [],
    );
    expect(await keys(name)).toHaveLength(files.length);
  });

  it("reverts the record and removes new bytes when Postgres refuses COMMIT", async () => {
    const name = `${siteName}-commit`;
    const doc = await create(name);
    const existing = await keys(name);
    const files = await visibleFiles(doc);
    const db = payload.db as unknown as PostgresAdapter;
    const id = (await db.beginTransaction())!;
    try {
      await payload.update({
        collection: "media",
        id: doc.id,
        locale: "en",
        data: { alt: "Pending replacement" },
        file: upload(`${name}-replacement.png`, replacementBytes),
        req: { transactionID: id },
      });
      expect(await visibleFiles(doc)).toEqual(files);
      expect((await keys(name)).length).toBeGreaterThan(existing.length);

      const transaction = db.sessions[id]!.db;
      await transaction.execute(sql`
        CREATE TEMP TABLE media_commit_check (id integer PRIMARY KEY DEFERRABLE INITIALLY DEFERRED)
        ON COMMIT DROP
      `);
      await transaction.execute(
        sql`INSERT INTO media_commit_check VALUES (1), (1)`,
      );
      await expect(db.commitTransaction(id)).rejects.toThrow();
    } finally {
      if (db.sessions[id]) await db.rollbackTransaction(id);
    }
    expect(await record(doc.id)).toEqual(doc);
    expect(await visibleFiles(doc)).toEqual(files);
    expect(await keys(name)).toEqual(existing);
  });

  it("keeps each original file when a referenced item makes a bulk delete fail", async () => {
    const name = `${siteName}-bulk`;
    const unused = await create(`${name}-unused`);
    const referenced = await create(`${name}-used`);
    await useOnPage(referenced, `${name}-page`);
    const existing = await keys(name);
    const beforeUnused = await visibleFiles(unused);
    const beforeUsed = await visibleFiles(referenced);

    const refused = await send(
      "DELETE",
      `/api/media?where[id][in]=${unused.id},${referenced.id}`,
      admin,
    );
    expect(refused.status, refused.message).toBe(400);
    expect(await record(unused.id)).toEqual(unused);
    expect(await record(referenced.id)).toEqual(referenced);
    expect(await visibleFiles(unused)).toEqual(beforeUnused);
    expect(await visibleFiles(referenced)).toEqual(beforeUsed);
    expect(await keys(name)).toEqual(existing);
  });
});
