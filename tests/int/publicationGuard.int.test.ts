import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import {
  createApiKey,
  createUser,
  liveRows,
  png,
  send,
  type Answer,
} from "./fixtures";
import { getTestPayload } from "./helpers";

describe("publication guard", () => {
  let payload: Payload;
  let site: number;
  let otherSite: number;
  let admin: { token: string };
  let editor: { token: string };
  let foreign: { token: string };
  let website: { apiKey: string };
  let index = 0;
  const suffix = `guard-${Date.now()}`;
  const next = () => `${suffix}-${++index}`;

  beforeAll(async () => {
    payload = await getTestPayload();
    const createSite = async () => {
      const slug = next();
      const site = await payload.create({
        collection: "sites",
        data: { name: slug, slug, locales: ["en", "fa"], defaultLocale: "en" },
      });
      return site.id;
    };
    site = await createSite();
    otherSite = await createSite();
    admin = await createUser(payload, suffix, "site-admin", [site]);
    editor = await createUser(payload, `${suffix}-editor`, "site-editor", [
      site,
    ]);
    foreign = await createUser(payload, `${suffix}-foreign`, "site-admin", [
      otherSite,
    ]);
    website = { apiKey: await createApiKey(payload, site) };
  });

  const okay = (answer: Answer, status = 200) => {
    expect(
      answer.status,
      `${answer.message}: ${JSON.stringify(answer.errors)}`,
    ).toBe(status);
    return answer;
  };

  async function page(extra = {}) {
    const title = next();
    return okay(
      await send("POST", "/api/pages?locale=en", admin, {
        title,
        slug: title,
        site,
        _status: "published",
        ...extra,
      }),
      201,
    ).doc!;
  }

  const patch = (id: number, query: string, data: object, auth = admin) =>
    send("PATCH", `/api/pages/${id}?${query}`, auth, data);

  const state = (
    id: number,
    auth: { token?: string; apiKey?: string } = admin,
  ) => send("GET", `/api/pages/${id}/language-state?locale=fa`, auth);

  const approve = (id: number, fingerprint: unknown, auth = admin) =>
    send("POST", `/api/pages/${id}/approve-language`, auth, {
      locale: "fa",
      fingerprint,
    });

  async function persianDraft(id: number, title = "عنوان آزمایشی") {
    okay(await patch(id, "locale=fa&draft=true", { title, _status: "draft" }));
    return okay(await state(id)).body;
  }

  async function publishBoth(id: number) {
    const pending = await persianDraft(id);
    expect(pending.complete).toBe(true);
    okay(await approve(id, pending.fingerprint));
    okay(
      await patch(id, "locale=en", {
        _status: "published",
        languages: ["en", "fa"],
      }),
    );
  }

  async function media(alt = "Synthetic image") {
    const record = await payload.create({
      collection: "media",
      locale: "en",
      data: { alt, site },
      file: {
        data: png,
        name: `${next()}.png`,
        mimetype: "image/png",
        size: png.length,
      },
    });
    return record.id;
  }

  it("rolls back an English publish with unfinished Persian and ignores forged approvals", async () => {
    const doc = await page();
    const before = await liveRows(payload, "pages", doc.id);
    const original = await persianDraft(doc.id);
    await persianDraft(doc.id, "عنوان آزمایشی جدید");
    expect((await approve(doc.id, original.fingerprint)).status).toBe(409);
    const result = await patch(doc.id, "locale=en", {
      title: "Should not be public",
      _status: "published",
      languages: ["en", "fa"],
      approvals: {
        fa: {
          approvedBy: 1,
          approvedAt: new Date().toISOString(),
          fingerprint: original.fingerprint,
        },
      },
    });
    expect(result.status).toBe(400);
    expect(await liveRows(payload, "pages", doc.id)).toBe(before);
    const biling = okay(
      await send("GET", `/api/pages/${doc.id}?locale=all`, website),
    ).body;
    expect(biling).toMatchObject({
      title: { en: doc.title, fa: null },
      languages: ["en"],
    });
    expect(biling.approvals).toBeUndefined();
    expect(biling.updatedBy).toBeUndefined();
  });

  it("keeps approved Persian live through an unapproved draft and refuses the reverse incomplete publish", async () => {
    const doc = await page();
    await publishBoth(doc.id);
    const live = await liveRows(payload, "pages", doc.id);
    okay(
      await patch(doc.id, "locale=en&draft=true", {
        title: "",
        _status: "draft",
      }),
    );
    const nextFa = await persianDraft(doc.id, "عنوان جدید");
    okay(await approve(doc.id, nextFa.fingerprint));
    expect(
      (await patch(doc.id, "locale=fa", { _status: "published" })).status,
    ).toBe(400);
    expect(await liveRows(payload, "pages", doc.id)).toBe(live);
    expect(
      okay(
        await send("GET", `/api/pages/${doc.id}?locale=fa&draft=true`, website),
      ).body.title,
    ).toBe("عنوان آزمایشی");
  });

  it("scopes language actions to site staff and restricts approval to admins", async () => {
    const doc = await page();
    const current = await persianDraft(doc.id);
    okay(await state(doc.id, editor));
    expect((await state(doc.id, foreign)).status).toBe(404);
    expect((await state(doc.id, website)).status).toBe(403);
    expect((await approve(doc.id, current.fingerprint, editor)).status).toBe(
      403,
    );
    expect((await approve(doc.id, current.fingerprint, foreign)).status).toBe(
      404,
    );
    okay(await approve(doc.id, current.fingerprint));
  });

  it("refuses ambiguous saves, single-language publication, and token query probing", async () => {
    const doc = await page();
    expect(
      (await patch(doc.id, "locale=en", { title: "Ambiguous" })).status,
    ).toBe(400);
    expect(
      (
        await patch(doc.id, "locale=en&publishSpecificLocale=en", {
          _status: "published",
        })
      ).status,
    ).toBe(400);
    for (const query of [
      "locale=fa&where[slug][equals]=trial",
      "locale=all&sort=title",
      "where[approvals.fa][exists]=true",
      "where[seo.metaTitle][exists]=true",
    ])
      expect((await send("GET", `/api/pages?${query}`, website)).status).toBe(
        400,
      );
    okay(
      await send(
        "GET",
        `/api/pages?locale=en&where[slug][equals]=${doc.slug}`,
        website,
      ),
    );
    expect((await send("GET", "/api/pages/versions", website)).status).toBe(
      403,
    );
  });

  it("keeps the entire bulk publication unchanged when one document fails", async () => {
    const a = await page();
    const b = await page();
    const good = await persianDraft(a.id);
    await persianDraft(b.id);
    okay(await approve(a.id, good.fingerprint));
    const one = await liveRows(payload, "pages", a.id);
    const two = await liveRows(payload, "pages", b.id);
    const url = `/api/pages?locale=en&draft=true&where[id][in][0]=${a.id}&where[id][in][1]=${b.id}`;
    const result = await send("PATCH", url, admin, {
      _status: "published",
      languages: ["en", "fa"],
    });
    expect(result.status, result.message).toBe(400);
    expect(await liveRows(payload, "pages", a.id)).toBe(one);
    expect(await liveRows(payload, "pages", b.id)).toBe(two);
  });

  it("will not let an editor take Persian offline, singly or in bulk", async () => {
    const doc = await page();
    await publishBoth(doc.id);
    expect(
      (await patch(doc.id, "locale=en", { _status: "draft" }, editor)).status,
    ).toBe(403);
    expect(
      (
        await patch(
          doc.id,
          "locale=en",
          { deletedAt: new Date().toISOString() },
          editor,
        )
      ).status,
    ).toBe(403);
    expect((await send("DELETE", `/api/pages/${doc.id}`, editor)).status).toBe(
      403,
    );
    const url = `/api/pages?locale=en&where[id][equals]=${doc.id}`;
    expect(
      (await send("PATCH", url, editor, { _status: "draft" })).status,
    ).toBe(400);
    expect(
      okay(await send("GET", `/api/pages/${doc.id}?locale=fa`, website)).body
        .title,
    ).toBe("عنوان آزمایشی");

    await persianDraft(doc.id, "ویرایش ناتمام");
    okay(
      await patch(doc.id, "locale=en", {
        _status: "published",
        languages: ["en"],
      }),
    );
    expect(
      okay(await send("GET", `/api/pages/${doc.id}?locale=fa`, website)).body
        .title,
    ).toBeNull();
  });

  it("refuses cross-site media even on a draft", async () => {
    const doc = await page();
    const asset = await payload.create({
      collection: "media",
      locale: "en",
      data: { alt: "Other site", site: otherSite },
      file: {
        data: png,
        name: `${next()}.png`,
        mimetype: "image/png",
        size: png.length,
      },
    });
    const answer = await patch(doc.id, "locale=en&draft=true", {
      seo: { ogImage: asset.id },
      _status: "draft",
    });
    expect(answer.status).toBe(400);
    expect(answer.errors.map((error) => error.path)).toContain("seo.ogImage");
  });

  it("requires same-save approval of live Persian category names", async () => {
    const name = next();
    const created = okay(
      await send("POST", "/api/categories?locale=en", admin, {
        name,
        slug: name,
        site,
        kind: "post",
      }),
      201,
    ).doc!;
    const path = `/api/categories/${created.id}?locale=fa`;
    const initial = { name: "دسته اول", languages: ["en", "fa"] };
    expect((await send("PATCH", path, admin, initial)).status).toBe(400);
    okay(
      await send("PATCH", path, admin, {
        ...initial,
        confirmLanguages: ["fa"],
      }),
    );
    expect(
      (await send("PATCH", path, admin, { name: "دسته دوم" })).status,
    ).toBe(400);
    expect(okay(await send("GET", path, website)).body.name).toBe("دسته اول");
    const confirmed = okay(
      await send("PATCH", path, admin, {
        name: "دسته دوم",
        confirmLanguages: ["fa"],
      }),
    );
    expect(confirmed.doc).not.toHaveProperty("confirmLanguages");
    expect(okay(await send("GET", path, website)).body.name).toBe("دسته دوم");
  });

  it("requires same-save approval of live Persian media descriptions", async () => {
    const image = await media();
    const path = `/api/media/${image}?locale=fa`;
    const initial = { alt: "عکس اول", languages: ["en", "fa"] };
    expect((await send("PATCH", path, admin, initial)).status).toBe(400);
    okay(
      await send("PATCH", path, admin, {
        ...initial,
        confirmLanguages: ["fa"],
      }),
    );
    expect(
      (
        await send("PATCH", path, editor, {
          alt: "عکس دوم",
          confirmLanguages: ["fa"],
        })
      ).status,
    ).toBe(400);
    expect((await send("PATCH", path, admin, { alt: "عکس دوم" })).status).toBe(
      400,
    );
    expect(okay(await send("GET", path, website)).body.alt).toBe("عکس اول");
    okay(
      await send("PATCH", path, admin, {
        alt: "عکس دوم",
        confirmLanguages: ["fa"],
      }),
    );
    expect(okay(await send("GET", path, website)).body.alt).toBe("عکس دوم");
  });

  it("serializes loss of a media description against a Persian publication", async () => {
    const image = await media();
    const imagePath = `/api/media/${image}?locale=fa`;
    okay(
      await send("PATCH", imagePath, admin, {
        alt: "تصویر",
        languages: ["en", "fa"],
        confirmLanguages: ["fa"],
      }),
    );
    const doc = await page({ seo: { ogImage: image } });
    const review = await persianDraft(doc.id);
    okay(await approve(doc.id, review.fingerprint));
    const [publish, withdraw] = await Promise.all([
      patch(doc.id, "locale=en", {
        _status: "published",
        languages: ["en", "fa"],
      }),
      send("PATCH", imagePath, admin, { languages: ["en"] }),
    ]);
    expect([publish.status, withdraw.status].sort()).toEqual([200, 400]);
    const publicPage = okay(
      await send("GET", `/api/pages/${doc.id}?locale=fa&depth=1`, website),
    ).body;
    if (publish.status === 200) {
      expect(publicPage.title).toBe("عنوان آزمایشی");
      expect((publicPage.seo as { ogImage: { alt: string } }).ogImage.alt).toBe(
        "تصویر",
      );
    } else {
      expect(publicPage.title).toBeNull();
    }
  });
});
