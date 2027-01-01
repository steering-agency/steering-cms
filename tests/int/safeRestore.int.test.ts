/**
 * No restore changes the live page: every draft collection, every role, and
 * every way of asking.
 */
import { sql } from "@payloadcms/db-postgres";
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import {
  VERSIONED,
  contentData,
  count,
  createApiKey,
  createSite,
  createUser,
  liveRows,
  publishedFields,
  query,
  send,
  versionsOf,
  type Versioned,
} from "./fixtures";
import { getTestPayload, rest } from "./helpers";

type Auth = { token?: string; apiKey?: string };

/** Who tries, and whether the restore is theirs to make. */
const IDENTITIES = [
  ["super-admin", true],
  ["site-admin", true],
  ["site-editor", true],
  ["two-site editor", true],
  ["other site's admin", false],
  ["other site's editor", false],
  ["disabled user", false],
  ["this site's token", false],
  ["other site's token", false],
  ["anonymous", false],
] as const;

type Identity = (typeof IDENTITIES)[number][0];

type Variant = {
  name: string;
  method?: string;
  path: (collection: string, version: number) => string;
  body?: object;
  headers?: Record<string, string>;
  /** Reaches the restore. The others must answer without restoring. */
  restores: boolean;
};

const plain = (collection: string, version: number) =>
  `/api/${collection}/versions/${version}`;

const withQuery = (search: string) => (c: string, v: number) =>
  `${plain(c, v)}${search}`;

const VARIANTS: Variant[] = [
  { name: "no parameters", path: plain, restores: true },
  { name: "draft=false", path: withQuery("?draft=false"), restores: true },
  { name: "draft=true", path: withQuery("?draft=true"), restores: true },
  { name: "empty draft", path: withQuery("?draft="), restores: true },
  {
    name: "publish flags",
    path: withQuery("?draft=0&publishAllLocales=true&autosave=false"),
    restores: true,
  },
  {
    name: "body draft=false",
    path: plain,
    body: { draft: false, _status: "published" },
    restores: true,
  },
  {
    name: "trailing slash",
    path: (c, v) => `${plain(c, v)}/?draft=false`,
    restores: true,
  },
  {
    name: "double slash",
    path: (c, v) => `/api/${c}//versions/${v}?draft=false`,
    restores: true,
  },
  {
    name: "upper case",
    path: (c, v) => `/api/${c}/VERSIONS/${v}?draft=false`,
    restores: true,
  },
  {
    name: "percent encoded",
    path: (c, v) => `/api/${c}/%76ersions/${v}?draft=false`,
    restores: true,
  },
  {
    name: "method override",
    path: withQuery("?draft=false"),
    headers: { "X-Payload-HTTP-Method-Override": "GET" },
    restores: false,
  },
  { name: "PUT", method: "PUT", path: plain, restores: false },
  { name: "PATCH", method: "PATCH", path: plain, restores: false },
  { name: "DELETE", method: "DELETE", path: plain, restores: false },
];

describe("safe restore", () => {
  let payload: Payload;
  let siteA: number;
  let siteB: number;
  const people = {} as Record<Identity, Auth>;
  let counter = 0;
  const stamp = Date.now();
  const unique = () => `r${(counter += 1)}-${stamp}`;
  const fixtures = new Map<
    string,
    Awaited<ReturnType<typeof publishedFields>>
  >();

  beforeAll(async () => {
    payload = await getTestPayload();
    siteA = await createSite(payload, "restore-a", "en");
    siteB = await createSite(payload, "restore-b", "en");
    const user = async (
      identity: Identity,
      role: "super-admin" | "site-admin" | "site-editor",
      sites: number[],
    ) => {
      const made = await createUser(payload, "restore", role, sites);
      people[identity] = { token: made.token };
      return made.id;
    };
    await user("super-admin", "super-admin", []);
    await user("site-admin", "site-admin", [siteA]);
    await user("site-editor", "site-editor", [siteA]);
    await user("two-site editor", "site-editor", [siteA, siteB]);
    await user("other site's admin", "site-admin", [siteB]);
    await user("other site's editor", "site-editor", [siteB]);
    const disabled = await user("disabled user", "site-admin", [siteA]);
    await payload.update({
      collection: "users",
      id: disabled,
      data: { active: false },
    });
    people["this site's token"] = {
      apiKey: await createApiKey(payload, siteA),
    };
    people["other site's token"] = {
      apiKey: await createApiKey(payload, siteB),
    };
    people["anonymous"] = {};
  });

  const admin = () => people["super-admin"];

  const create = async (
    collection: Versioned,
    data: { site: number },
    query_ = "locale=en",
  ) => {
    const key = `${collection}:${data.site}`;
    let fields = fixtures.get(key);
    if (!fields) {
      fields = await publishedFields(payload, collection, data.site);
      if (fields.cover) {
        const translated = await send(
          "PATCH",
          `/api/media/${fields.cover}?locale=fa`,
          admin(),
          {
            alt: "تصویر",
            languages: ["en", "fa"],
            confirmLanguages: ["fa"],
          },
        );
        expect(translated.status, translated.message).toBe(200);
      }
      fixtures.set(key, fields);
    }
    const answer = await send("POST", `/api/${collection}?${query_}`, admin(), {
      ...fields,
      ...data,
    });
    expect(answer.status, answer.message).toBe(201);
    return answer.doc!.id;
  };

  const patch = async (
    collection: Versioned,
    id: number,
    data: object,
    query_ = "locale=en",
  ) => {
    const answer = await send(
      "PATCH",
      `/api/${collection}/${id}?${query_}`,
      admin(),
      data,
    );
    expect(answer.status, answer.message).toBe(200);
  };

  /** Published as "old", then as "live". The oldest version is the one tried. */
  const twice = async (collection: Versioned) => {
    const value = unique();
    const id = await create(
      collection,
      contentData(`Old ${value}`, siteA, {
        slug: value,
        _status: "published",
      }),
    );
    const path = `/api/${collection}/${id}`;
    await patch(
      collection,
      id,
      {
        title: `Old ${value}`,
        ...(collection === "projects" ? { client: "استودیو نمونه" } : {}),
        _status: "draft",
      },
      "locale=fa&draft=true",
    );
    const review = await send(
      "GET",
      `${path}/language-state?locale=fa`,
      admin(),
    );
    const approved = await send("POST", `${path}/approve-language`, admin(), {
      locale: "fa",
      fingerprint: review.body.fingerprint,
    });
    expect(approved.status, approved.message).toBe(200);
    await patch(collection, id, {
      _status: "published",
      languages: ["en", "fa"],
    });
    const oldest = (await versionsOf(payload, collection, id)).at(-1)!.id;
    await patch(collection, id, {
      title: `Live ${value}`,
      _status: "published",
    });
    return { id, value, oldest };
  };

  const read = async (collection: Versioned, id: number, auth = admin()) => {
    const both = [];
    for (const locale of ["fa", "en"]) {
      const response = await rest(
        `/api/${collection}/${id}?locale=${locale}&depth=0`,
        // Signed in by default: an API key would run into its request limit.
        auth,
      );
      both.push(`${response.status} ${await response.text()}`);
    }
    return both.join("\n");
  };

  /** Everything a restore must leave alone. */
  const public_ = async (collection: Versioned, id: number) => ({
    rows: await liveRows(payload, collection, id),
    read: await read(collection, id),
    jobs: await count(payload, "payload_jobs"),
  });

  for (const collection of VERSIONED) {
    describe(collection, () => {
      for (const [identity, allowed] of IDENTITIES) {
        it(`${identity}: ${allowed ? "restores a draft only" : "restores nothing"}`, async () => {
          const { id, value, oldest } = await twice(collection);
          const before = await public_(collection, id);
          expect(before.read).toContain(`Live ${value}`);

          for (const variant of VARIANTS) {
            const versions = await versionsOf(payload, collection, id);
            const response = await rest(variant.path(collection, oldest), {
              ...people[identity],
              method: variant.method ?? "POST",
              headers: {
                "Content-Type": "application/json",
                ...variant.headers,
              },
              body: variant.body ? JSON.stringify(variant.body) : undefined,
            });
            const text = await response.text();
            const label = `${identity} / ${variant.name}: ${response.status} ${text.slice(0, 200)}`;
            const after = await versionsOf(payload, collection, id);

            expect(await public_(collection, id), label).toEqual(before);
            if (allowed && variant.restores) {
              expect(response.status, label).toBe(200);
              expect(after.length, label).toBe(versions.length + 1);
              expect(after.at(-1)!.version._status, label).toBe("draft");
              expect(after.at(-1)!.version.title!.fa, label).toBe(
                `Old ${value}`,
              );
            } else {
              expect(after.length, label).toBe(versions.length);
              if (variant.restores) {
                expect([401, 403, 404], label).toContain(response.status);
              }
            }
          }
        });
      }

      it("refuses a version of another site for those who can see both", async () => {
        const { id, oldest } = await twice(collection);
        // As if the document had been moved here before moves were refused.
        await query(
          payload,
          sql`UPDATE ${sql.identifier(`_${collection}_v`)}
                SET version_site_id = ${siteB} WHERE id = ${oldest}`,
        );
        const before = await public_(collection, id);
        const versions = JSON.stringify(
          await versionsOf(payload, collection, id),
        );

        for (const identity of ["super-admin", "two-site editor"] as const) {
          for (const search of ["", "?draft=false", "?draft=true"]) {
            const answer = await send(
              "POST",
              `${plain(collection, oldest)}${search}`,
              people[identity],
            );
            expect(answer.status, `${identity} ${search}`).toBe(409);
            expect(answer.message).toBe(
              "This version belongs to another site and cannot be restored.",
            );
          }
        }
        for (const identity of ["site-admin", "other site's admin"] as const) {
          const answer = await send(
            "POST",
            plain(collection, oldest),
            people[identity],
          );
          expect([403, 404], identity).toContain(answer.status);
        }
        expect(await public_(collection, id)).toEqual(before);
        expect(JSON.stringify(await versionsOf(payload, collection, id))).toBe(
          versions,
        );
      });

      it("refuses a version whose slug was taken since", async () => {
        const { id, value, oldest } = await twice(collection);
        await patch(
          collection,
          id,
          {
            slug: { en: `${value}-new`, fa: `${value}-new` },
            _status: "published",
            languages: ["en"],
          },
          "locale=all",
        );
        await create(
          collection,
          contentData("Taker", siteA, { slug: value, _status: "published" }),
        );
        const before = await public_(collection, id);
        const versions = (await versionsOf(payload, collection, id)).length;
        const answer = await send("POST", plain(collection, oldest), admin());
        expect(answer.status, answer.message).toBe(400);
        expect(answer.errors.map((e) => e.message).join()).toContain(
          "already used",
        );
        expect(await public_(collection, id)).toEqual(before);
        expect(await versionsOf(payload, collection, id)).toHaveLength(
          versions,
        );
      });

      it("restores a document that exists in English only", async () => {
        const value = unique();
        const id = await create(
          collection,
          contentData(`Old ${value}`, siteA, { _status: "published" }),
          "locale=en",
        );
        await patch(
          collection,
          id,
          { title: `Live ${value}`, _status: "published" },
          "locale=en",
        );
        const oldest = (await versionsOf(payload, collection, id))[0]!.id;
        const before = await public_(collection, id);
        const answer = await send("POST", plain(collection, oldest), admin());
        expect(answer.status, answer.message).toBe(200);
        expect(await public_(collection, id)).toEqual(before);
        const latest = (await versionsOf(payload, collection, id)).at(-1)!;
        expect(latest.version.title!.en).toBe(`Old ${value}`);
      });

      it("leaves a pending draft's page live and an offline page offline", async () => {
        const pending = await twice(collection);
        await patch(
          collection,
          pending.id,
          { title: "Pending" },
          "locale=fa&draft=true",
        );
        const offline = await twice(collection);
        await patch(collection, offline.id, { _status: "draft" });

        for (const { id, oldest } of [pending, offline]) {
          const before = await public_(collection, id);
          const answer = await send("POST", plain(collection, oldest), admin());
          expect(answer.status, answer.message).toBe(200);
          expect(await public_(collection, id)).toEqual(before);
        }
        // As the website sees it.
        const website = people["this site's token"];
        expect(await read(collection, offline.id, website)).not.toContain(
          "Live",
        );
      });

      it("refuses a Local API restore, with or without access checks", async () => {
        const { id, oldest } = await twice(collection);
        const before = await public_(collection, id);
        const versions = (await versionsOf(payload, collection, id)).length;
        const user = await payload.find({
          collection: "users",
          where: { role: { equals: "super-admin" } },
          limit: 1,
        });
        for (const options of [
          {},
          {
            overrideAccess: false,
            user: { ...user.docs[0]!, collection: "users" },
          },
          { draft: true },
        ]) {
          await expect(
            payload.restoreVersion({
              collection,
              id: String(oldest),
              ...(options as object),
            }),
          ).rejects.toThrow("A version can only be restored as a draft.");
        }
        expect(await public_(collection, id)).toEqual(before);
        expect(await versionsOf(payload, collection, id)).toHaveLength(
          versions,
        );
      });

      it("does not change the live page while a publish runs", async () => {
        const { id, value, oldest } = await twice(collection);
        const { pool } = payload.db as unknown as {
          pool: {
            connect: () => Promise<{
              query: (text: string, values?: unknown[]) => Promise<unknown>;
              release: () => void;
            }>;
          };
        };
        for (const [round, restoreFirst] of [true, false].entries()) {
          // Holds the lock both writes take, so that they overlap.
          const client = await pool.connect();
          const key = [`cms-slug:${collection}`, siteA];
          await client.query("SELECT pg_advisory_lock(hashtext($1), $2)", key);
          const title = `Published ${round} ${value}`;
          const restore = () =>
            send("POST", plain(collection, oldest), admin());
          const publish = () =>
            send("PATCH", `/api/${collection}/${id}?locale=en`, admin(), {
              title,
              _status: "published",
              languages: ["en"],
            });
          const first = restoreFirst ? restore() : publish();
          await new Promise((resolve) => setTimeout(resolve, 500));
          const second = restoreFirst ? publish() : restore();
          await new Promise((resolve) => setTimeout(resolve, 500));
          await client.query(
            "SELECT pg_advisory_unlock(hashtext($1), $2)",
            key,
          );
          client.release();

          const results = await Promise.all([first, second]);
          expect(results.map((r) => r.status)).toEqual([200, 200]);
          const live = await send(
            "GET",
            `/api/${collection}/${id}?locale=en`,
            admin(),
          );
          expect(live.body.title).toBe(title);
        }
      });
    });
  }
});
