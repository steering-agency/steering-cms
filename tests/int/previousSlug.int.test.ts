import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { defaultLocaleOf } from "@/lib/locales";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";

type JobInput = {
  siteId: string;
  event: string;
  slug?: string | null;
  previousSlug?: string | null;
};

describe("previousSlug on publish", () => {
  let payload: Payload;
  let token: string;
  let siteId: number;
  let slugLocale: "fa" | "en";
  const suffix = Date.now();

  beforeAll(async () => {
    payload = await getTestPayload();
    slugLocale = defaultLocaleOf(payload.config);
    const site = await payload.create({
      collection: "sites",
      data: {
        name: "Slug",
        slug: `slug-${suffix}`,
        locales: ["fa", "en"],
        defaultLocale: "en",
      },
      overrideAccess: true,
    });
    siteId = site.id;
    const email = `super-slug-${suffix}@example.com`;
    await payload.create({
      collection: "users",
      data: { email, password, role: "super-admin" },
      overrideAccess: true,
    });
    token = await login(payload, email, password);
  }, 120_000);

  // Same REST calls as the admin UI.
  const save = async (path: string, method: string, body: object) => {
    const response = await rest(path, {
      token,
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.ok, `${method} ${path}`).toBe(true);
    return ((await response.json()) as { doc: { id: number } }).doc.id;
  };

  const createPublished = (slug: string) =>
    save("/api/pages?locale=en", "POST", {
      title: slug,
      slug,
      site: siteId,
      _status: "published",
    });

  const lastJob = async (): Promise<JobInput> => {
    const jobs = await payload.find({
      collection: "payload-jobs",
      sort: "-id",
      limit: 50,
      overrideAccess: true,
    });
    const inputs = jobs.docs.map((job) => job.input as JobInput);
    return inputs.find((input) => input.siteId === String(siteId))!;
  };

  it("sends it when the slug changes while publishing", async () => {
    const id = await createPublished(`direct-old-${suffix}`);
    if (slugLocale === "en") {
      await save(`/api/pages/${id}?locale=en`, "PATCH", {
        slug: `direct-new-${suffix}`,
        _status: "published",
      });
    } else {
      await save(`/api/pages/${id}?locale=${slugLocale}&draft=true`, "PATCH", {
        slug: `direct-new-${suffix}`,
      });
      await save(`/api/pages/${id}?locale=en`, "PATCH", {
        _status: "published",
      });
    }
    expect(await lastJob()).toMatchObject({
      event: "publish",
      slug: `direct-new-${suffix}`,
      previousSlug: `direct-old-${suffix}`,
    });
  });

  it("sends the published slug after draft saves", async () => {
    const id = await createPublished(`draft-old-${suffix}`);
    for (const slug of [`draft-mid-${suffix}`, `draft-new-${suffix}`]) {
      await save(`/api/pages/${id}?locale=${slugLocale}&draft=true`, "PATCH", {
        slug,
      });
    }
    await save(`/api/pages/${id}?locale=en`, "PATCH", {
      _status: "published",
    });
    expect(await lastJob()).toMatchObject({
      event: "publish",
      slug: `draft-new-${suffix}`,
      previousSlug: `draft-old-${suffix}`,
    });
  });

  it("omits it when the published slug is unchanged", async () => {
    const slug = `same-${suffix}`;
    const id = await createPublished(slug);
    await save(`/api/pages/${id}?locale=en`, "PATCH", {
      title: "Renamed",
      _status: "published",
    });
    expect((await lastJob()).previousSlug ?? null).toBeNull();

    // A draft rename that is reverted was never public.
    await save(`/api/pages/${id}?locale=${slugLocale}&draft=true`, "PATCH", {
      slug: `never-public-${suffix}`,
    });
    await save(`/api/pages/${id}?locale=${slugLocale}&draft=true`, "PATCH", {
      slug,
    });
    await save(`/api/pages/${id}?locale=en`, "PATCH", {
      _status: "published",
    });
    const job = await lastJob();
    expect(job).toMatchObject({ event: "publish", slug });
    expect(job.previousSlug ?? null).toBeNull();
  });
});
