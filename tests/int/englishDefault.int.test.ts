/**
 * The installation with `CMS_DEFAULT_LOCALE=en`, run in this process: the
 * server the other tests use keeps the default, `fa`.
 */
import { handleEndpoints, type Payload, type SanitizedConfig } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createSite,
  createUser,
  send,
  contentData,
  publishedFields,
} from "./fixtures";
import { API } from "./helpers";

// Before any import: the configuration reads it once, when it is first loaded.
vi.hoisted(() => {
  process.env.CMS_DEFAULT_LOCALE = "en";
  process.env.CMS_JOBS_AUTORUN = "false";
});

describe("English as the default language", () => {
  let payload: Payload;
  let config: SanitizedConfig;
  let site: number;
  let token: string;
  const stamp = Date.now();

  beforeAll(async () => {
    const { getPayload } = await import("payload");
    config = await (await import("@payload-config")).default;
    payload = await getPayload({ config });
    site = await createSite(payload, "english", "en");
    token = (await createUser(payload, "english", "super-admin")).token;
  });

  // Other test files may share this process.
  afterAll(() => {
    delete process.env.CMS_DEFAULT_LOCALE;
    delete process.env.CMS_JOBS_AUTORUN;
  });

  const local = async (method: string, path: string, body?: object) => {
    const response = await handleEndpoints({
      config,
      request: new Request(`${API}${path}`, {
        method,
        headers: {
          Authorization: `JWT ${token}`,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
    });
    const json = (await response.json()) as {
      doc?: Record<string, unknown> & { id: number };
      message?: string;
    } & Record<string, unknown>;
    return { status: response.status, json };
  };

  it("takes the setting", () => {
    expect(config.localization).toMatchObject({
      defaultLocale: "en",
      fallback: false,
    });
  });

  it("makes the slug from the English title and keeps Persian empty", async () => {
    const created = await local("POST", "/api/posts", {
      ...contentData(`English Title ${stamp}`, site),
      ...(await publishedFields(payload, "posts", site)),
      excerpt: "english only",
      _status: "published",
    });
    expect(created.status, created.json.message).toBe(201);
    const id = created.json.doc!.id;
    const slug = `english-title-${stamp}`;
    expect(created.json.doc!.slug).toBe(slug);

    const persian = await local("PATCH", `/api/posts/${id}?locale=fa`, {
      title: "عنوان فارسی",
      slug: "something-else",
      _status: "published",
    });
    expect(persian.status, persian.json.message).toBe(200);
    expect(persian.json.doc!.slug).toBe(slug);
    expect(persian.json.doc!.excerpt ?? null).toBeNull();

    // No locale named: English is what a request reads.
    const read = await local("GET", `/api/posts/${id}`);
    expect(read.json.title).toBe(`English Title ${stamp}`);
  });

  it("refuses single-language publishing", async () => {
    const answer = await local(
      "POST",
      "/api/pages?publishSpecificLocale=fa",
      contentData(`Refused ${stamp}`, site, { _status: "published" }),
    );
    expect(answer.status).toBe(400);
  });

  it("is served by the same database as the Persian default", async () => {
    // The server, with `fa`, reads what was written here.
    const created = await local("POST", "/api/pages", {
      ...contentData(`Shared ${stamp}`, site),
      _status: "published",
    });
    expect(created.status, created.json.message).toBe(201);
    const read = await send(
      "GET",
      `/api/pages/${created.json.doc!.id}?locale=en`,
      { token },
    );
    expect(read.status, read.message).toBe(200);
    expect(read.body.title).toBe(`Shared ${stamp}`);
  });
});
