import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { API, getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";
const suffix = Date.now();
const json = { "Content-Type": "application/json" };
const DENIED = [403, 404];
const LOCKS = "payload-locked-documents";

type Person =
  "root" | "a1" | "a2" | "adminA" | "adminB" | "editorB" | "both" | "disabled";

type Lock = {
  id: number;
  document: { relationTo: string; value: number };
  user: { relationTo: string; value: number };
};

describe("edit locks", () => {
  let payload: Payload;
  let siteA: number;
  let siteB: number;
  let apiKey: string;
  const ids = {} as Record<Person, number>;
  const tokens = {} as Record<Person, string>;
  let counter = 0;

  async function newPage(site: number = siteA) {
    counter += 1;
    const page = await payload.create({
      collection: "pages",
      locale: "en",
      data: {
        title: `Lock ${counter}`,
        slug: `lock-${counter}-${suffix}`,
        site,
        _status: "published",
      },
      overrideAccess: true,
    });
    return page.id;
  }

  /** The same write the admin form action makes, with no access check. */
  async function hold(
    person: Person,
    value: number,
    relationTo: string = "pages",
  ) {
    const lock = await payload.db.create({
      collection: LOCKS,
      data: {
        document: { relationTo, value },
        user: { relationTo: "users", value: ids[person] },
      },
    });
    return lock.id as number;
  }

  const locksOn = async (value: number, relationTo = "pages") =>
    (
      await payload.find({
        collection: LOCKS,
        where: {
          and: [
            { "document.relationTo": { equals: relationTo } },
            { "document.value": { equals: value } },
          ],
        },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      })
    ).docs as unknown as Lock[];

  const holdersOf = async (value: number) =>
    (await locksOn(value)).map((lock) => lock.user.value);

  const save = (person: Person, page: number, title = "Saved") =>
    rest(`/api/pages/${page}?locale=en`, {
      token: tokens[person],
      method: "PATCH",
      headers: json,
      body: JSON.stringify({ title, _status: "published" }),
    });

  const visibleLocks = async (person: Person, page: number) => {
    const response = await rest(
      `/api/${LOCKS}?depth=0&where[document.relationTo][equals]=pages&where[document.value][equals]=${page}`,
      { token: tokens[person] },
    );
    expect(response.status).toBe(200);
    return ((await response.json()) as { docs: { id: number }[] }).docs.map(
      (doc) => doc.id,
    );
  };

  const patchLock = (person: Person, lock: number, body: object) =>
    rest(`/api/${LOCKS}/${lock}`, {
      token: tokens[person],
      method: "PATCH",
      headers: json,
      body: JSON.stringify(body),
    });

  const takeOver = (person: Person, lock: number, holder: Person = person) =>
    patchLock(person, lock, {
      user: { relationTo: "users", value: ids[holder] },
    });

  const deleteLock = (person: Person, lock: number) =>
    rest(`/api/${LOCKS}/${lock}`, { token: tokens[person], method: "DELETE" });

  /**
   * The form-state server function the edit view calls, over HTTP. The action
   * id is read from the production build.
   */
  async function openInAdmin(person: Person, page: number) {
    const manifest = JSON.parse(
      readFileSync(".next/server/server-reference-manifest.json", "utf8"),
    ) as { node: Record<string, { filename?: string }> };
    const action = Object.entries(manifest.node).find(
      ([, entry]) => entry.filename === "src/app/(payload)/layout.tsx",
    )?.[0];
    expect(action, "server action id").toBeTruthy();
    const response = await fetch(`${API}/admin/collections/pages/${page}`, {
      method: "POST",
      headers: {
        Accept: "text/x-component",
        Authorization: `JWT ${tokens[person]}`,
        "Content-Type": "text/plain;charset=UTF-8",
        "Next-Action": action!,
        Origin: API,
      },
      body: JSON.stringify([
        {
          name: "form-state",
          args: {
            collectionSlug: "pages",
            data: {},
            docPermissions: { fields: true },
            docPreferences: { fields: {} },
            id: page,
            operation: "update",
            renderAllFields: false,
            returnLockStatus: true,
            schemaPath: "pages",
            skipValidation: true,
            updateLastEdited: true,
          },
        },
      ]),
    });
    expect(response.status).toBe(200);
    return response.text();
  }

  beforeAll(async () => {
    payload = await getTestPayload();
    const site = async (key: string) =>
      (
        await payload.create({
          collection: "sites",
          data: {
            name: `Locks ${key}`,
            slug: `locks-${key}-${suffix}`,
            locales: ["fa", "en"],
            defaultLocale: "en",
          },
          overrideAccess: true,
        })
      ).id;
    siteA = await site("a");
    siteB = await site("b");
    apiKey = String(
      (
        await payload.create({
          collection: "api-tokens",
          data: { name: "Locks", site: siteA, enableAPIKey: true },
          overrideAccess: true,
        })
      ).apiKey,
    );

    const people: [Person, "super-admin" | "site-admin" | "site-editor"][] = [
      ["root", "super-admin"],
      ["a1", "site-editor"],
      ["a2", "site-editor"],
      ["adminA", "site-admin"],
      ["adminB", "site-admin"],
      ["editorB", "site-editor"],
      // Assigned to site A and site B.
      ["both", "site-editor"],
      ["disabled", "site-editor"],
    ];
    for (const [person, role] of people) {
      const email = `${person}-locks-${suffix}@example.com`;
      const onB = person === "adminB" || person === "editorB";
      const assigned =
        person === "both" ? [siteA, siteB] : [onB ? siteB : siteA];
      ids[person] = (
        await payload.create({
          collection: "users",
          data: {
            email,
            password,
            role,
            sites:
              role === "super-admin" ? [] : assigned.map((site) => ({ site })),
          },
          overrideAccess: true,
        })
      ).id;
      tokens[person] = await login(payload, email, password);
    }
    await payload.update({
      collection: "users",
      id: ids.disabled,
      data: { active: false },
      overrideAccess: true,
    });
  }, 120_000);

  describe("another site", () => {
    it("cannot see, change, take over or delete a lock", async () => {
      const page = await newPage();
      const lock = await hold("a1", page);
      for (const person of ["editorB", "adminB"] as const) {
        expect(await visibleLocks(person, page)).toEqual([]);
        expect(DENIED).toContain(
          (await rest(`/api/${LOCKS}/${lock}`, { token: tokens[person] }))
            .status,
        );
        expect(DENIED).toContain((await takeOver(person, lock)).status);
        expect(DENIED).toContain((await deleteLock(person, lock)).status);
        const where = `?where[id][equals]=${lock}`;
        await rest(`/api/${LOCKS}${where}`, {
          token: tokens[person],
          method: "PATCH",
          headers: json,
          body: JSON.stringify({
            user: { relationTo: "users", value: ids[person] },
          }),
        });
        await rest(`/api/${LOCKS}${where}`, {
          token: tokens[person],
          method: "DELETE",
        });
      }
      expect(await holdersOf(page)).toEqual([ids.a1]);
    });

    it("cannot create a lock through the lock API", async () => {
      const page = await newPage();
      for (const person of ["editorB", "a1", "root"] as const) {
        const response = await rest(`/api/${LOCKS}`, {
          token: tokens[person],
          method: "POST",
          headers: json,
          body: JSON.stringify({
            document: { relationTo: "pages", value: page },
            user: { relationTo: "users", value: ids.a2 },
          }),
        });
        expect(response.status, person).toBe(403);
      }
      expect(await locksOn(page)).toEqual([]);
    });

    it("cannot block a save with a lock made by the admin form", async () => {
      const page = await newPage();
      await openInAdmin("editorB", page);
      expect(await holdersOf(page), "the forged lock exists").toEqual([
        ids.editorB,
      ]);
      expect((await save("a1", page)).status).toBe(200);
      expect(await locksOn(page)).toEqual([]);
    });

    it("cannot block a delete or a bulk update", async () => {
      const page = await newPage();
      await hold("editorB", page);
      const bulk = await rest(
        `/api/pages?where[id][equals]=${page}&locale=en`,
        {
          token: tokens.a1,
          method: "PATCH",
          headers: json,
          body: JSON.stringify({ title: "Bulk", _status: "published" }),
        },
      );
      expect(bulk.status).toBe(200);
      expect(((await bulk.json()) as { errors: unknown[] }).errors).toEqual([]);

      await hold("editorB", page);
      const removed = await rest(`/api/pages/${page}`, {
        token: tokens.adminA,
        method: "DELETE",
      });
      expect(removed.status).toBe(200);
    });

    it("cannot block a site-scoped singleton or a site record", async () => {
      const navigation = (
        await payload.create({
          collection: "navigation",
          data: { site: siteA },
          overrideAccess: true,
        })
      ).id;
      for (const [slug, id, body] of [
        ["navigation", navigation, { items: [] }],
        ["sites", siteA, { name: "Locks a" }],
      ] as const) {
        await hold("adminB", id, slug);
        const response = await rest(`/api/${slug}/${id}`, {
          token: tokens.adminA,
          method: "PATCH",
          headers: json,
          body: JSON.stringify(body),
        });
        expect(response.status, slug).toBe(200);
      }
    });
  });

  it("does not let a disabled holder block a save", async () => {
    const page = await newPage();
    await hold("disabled", page);
    expect((await save("a1", page)).status).toBe(200);
  });

  describe("native locking between editors of one site", () => {
    it("warns the second editor and refuses their save", async () => {
      const page = await newPage();
      await openInAdmin("a1", page);
      expect(await holdersOf(page)).toEqual([ids.a1]);

      const seen = await openInAdmin("a2", page);
      expect(seen).toContain('"isLocked":true');
      expect(await holdersOf(page), "no second lock").toEqual([ids.a1]);
      expect(await visibleLocks("a2", page)).toHaveLength(1);

      expect((await save("a2", page)).status).toBe(423);
      expect((await save("a1", page)).status).toBe(200);
    });

    it("keeps a real lock when a newer foreign one sits on top", async () => {
      const page = await newPage();
      await hold("a1", page);
      await hold("editorB", page);
      expect((await save("a2", page)).status).toBe(423);
      // A refused write changes nothing, and the real holder is not blocked.
      expect((await holdersOf(page)).sort()).toEqual(
        [ids.a1, ids.editorB].sort(),
      );
      expect((await save("a1", page)).status).toBe(200);
      expect(await locksOn(page)).toEqual([]);
    });

    it("lets an editor take over, then blocks the previous holder", async () => {
      const page = await newPage();
      const lock = await hold("a1", page);
      expect((await takeOver("a2", lock)).status).toBe(200);
      expect(await holdersOf(page)).toEqual([ids.a2]);
      expect((await save("a1", page)).status).toBe(423);
      expect((await save("a2", page)).status).toBe(200);
    });

    it("only lets a take-over name the caller, on the same document", async () => {
      const page = await newPage();
      const other = await newPage(siteB);
      const lock = await hold("a1", page);
      expect((await takeOver("a2", lock, "editorB")).status).toBe(403);
      expect((await takeOver("a2", lock, "a1")).status).toBe(403);
      for (const value of [other, page]) {
        const moved = await patchLock("a2", lock, {
          document: { relationTo: "pages", value },
          user: { relationTo: "users", value: ids.a2 },
        });
        expect(moved.status).toBe(403);
      }
      expect((await locksOn(page))[0]?.user.value).toBe(ids.a1);
    });

    it("lets the holder release the lock", async () => {
      const page = await newPage();
      const lock = await hold("a1", page);
      expect(await visibleLocks("a1", page)).toEqual([lock]);
      expect((await deleteLock("a1", lock)).status).toBe(200);
      expect((await save("a2", page)).status).toBe(200);
    });

    it("shows and honours a super-admin's lock", async () => {
      const page = await newPage();
      const lock = await hold("root", page);
      expect(await visibleLocks("a2", page)).toEqual([lock]);
      expect((await save("a2", page)).status).toBe(423);
    });

    it("applies the rules per document in a bulk update", async () => {
      const free = await newPage();
      const held = await newPage();
      await hold("editorB", free);
      await hold("a1", held);
      const response = await rest(
        `/api/pages?where[id][in]=${free},${held}&locale=en`,
        {
          token: tokens.a2,
          method: "PATCH",
          headers: json,
          body: JSON.stringify({ title: "Bulk", _status: "published" }),
        },
      );
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        docs?: unknown[];
        errors: { data: { errors: { id: number }[] } }[];
      };
      expect(body.docs).toBeUndefined();
      expect(body.errors[0]!.data.errors.map((error) => error.id)).toEqual([
        held,
      ]);
      expect(
        (
          await payload.findByID({
            collection: "pages",
            id: free,
            locale: "en",
          })
        ).title,
      ).not.toBe("Bulk");
    });
  });

  describe("a user assigned to two sites", () => {
    /** One page per site, each with the one-site editor who belongs there. */
    const perSite = async () => [
      { page: await newPage(siteA), local: "a1", outsider: "editorB" } as const,
      { page: await newPage(siteB), local: "editorB", outsider: "a1" } as const,
    ];

    it("sees and honours real locks on both sites", async () => {
      for (const { page, local } of await perSite()) {
        await openInAdmin(local, page);
        const seen = await openInAdmin("both", page);
        expect(seen).toContain('"isLocked":true');
        expect(await visibleLocks("both", page)).toHaveLength(1);
        expect((await save("both", page)).status).toBe(423);
        expect(await holdersOf(page)).toEqual([ids[local]]);
        expect((await save(local, page)).status).toBe(200);
      }
    });

    it("can take over on both sites", async () => {
      for (const { page, local } of await perSite()) {
        const lock = await hold(local, page);
        expect((await takeOver("both", lock)).status).toBe(200);
        expect((await save(local, page)).status).toBe(423);
        expect((await save("both", page)).status).toBe(200);
      }
    });

    it("holds locks that block the editors of each site", async () => {
      for (const { page, local } of await perSite()) {
        await openInAdmin("both", page);
        expect(await holdersOf(page)).toEqual([ids.both]);
        const seen = await openInAdmin(local, page);
        expect(seen).toContain('"isLocked":true');
        expect((await save(local, page)).status).toBe(423);
        expect((await save("both", page)).status).toBe(200);
      }
    });

    // I.3: a holder who shares a site with the reader stays visible, even when
    // the locked document belongs to the holder's other site.
    it("keeps their lock out of reach of the other site", async () => {
      for (const { page, local, outsider } of await perSite()) {
        const lock = await hold("both", page);
        expect(await visibleLocks(local, page)).toEqual([lock]);
        expect(await visibleLocks(outsider, page)).toEqual([lock]);

        expect(DENIED).toContain((await takeOver(outsider, lock)).status);
        expect(DENIED).toContain((await deleteLock(outsider, lock)).status);
        expect(DENIED).toContain((await save(outsider, page)).status);
        const where = `/api/pages?where[id][equals]=${page}&locale=en`;
        await rest(where, { token: tokens[outsider], method: "DELETE" });

        expect(await holdersOf(page)).toEqual([ids.both]);
        expect((await save(local, page)).status).toBe(423);
      }
    });

    it("applies each site's real lock in one bulk update", async () => {
      const [a, b] = await perSite();
      const free = await newPage(siteB);
      await hold("a1", a!.page);
      await hold("editorB", b!.page);
      await hold("disabled", free);
      const response = await rest(
        `/api/pages?where[id][in]=${a!.page},${b!.page},${free}&locale=en`,
        {
          token: tokens.both,
          method: "PATCH",
          headers: json,
          body: JSON.stringify({ title: "Bulk", _status: "published" }),
        },
      );
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        docs?: unknown[];
        errors: { data: { errors: { id: number }[] } }[];
      };
      expect(body.docs).toBeUndefined();
      expect(
        body.errors[0]!.data.errors.map((error) => error.id).sort(),
      ).toEqual([a!.page, b!.page].sort());
      expect(
        (
          await payload.findByID({
            collection: "pages",
            id: free,
            locale: "en",
          })
        ).title,
      ).not.toBe("Bulk");
      expect(await holdersOf(a!.page)).toEqual([ids.a1]);
      expect(await holdersOf(b!.page)).toEqual([ids.editorB]);
    });

    it("loses the lock only on a site they are removed from", async () => {
      const [a, b] = await perSite();
      await hold("both", a!.page);
      await hold("both", b!.page);
      const assign = (sites: number[]) =>
        payload.update({
          collection: "users",
          id: ids.both,
          data: { sites: sites.map((site) => ({ site })) },
          overrideAccess: true,
        });
      await assign([siteA]);
      try {
        expect((await save("a1", a!.page)).status).toBe(423);
        expect((await save("editorB", b!.page)).status).toBe(200);
      } finally {
        await assign([siteA, siteB]);
      }
    });
  });

  // The hook that removes foreign locks runs before access and validation.
  describe("requests around the lock check", () => {
    it("leaves every lock in place when the write is refused", async () => {
      const page = await newPage();
      await hold("a1", page);
      await hold("editorB", page);
      for (const person of ["editorB", "adminB"] as const) {
        expect(DENIED, person).toContain((await save(person, page)).status);
      }
      const byToken = await rest(`/api/pages/${page}?locale=en`, {
        apiKey,
        method: "PATCH",
        headers: json,
        body: JSON.stringify({ title: "Token" }),
      });
      expect(byToken.status).toBe(403);
      expect((await holdersOf(page)).sort()).toEqual(
        [ids.a1, ids.editorB].sort(),
      );

      const invalid = await newPage();
      await hold("editorB", invalid);
      const rejected = await rest(`/api/pages/${invalid}?locale=en`, {
        token: tokens.a1,
        method: "PATCH",
        headers: json,
        body: JSON.stringify({
          seo: { canonicalUrl: "not-a-url" },
          _status: "published",
        }),
      });
      expect(rejected.status).toBe(400);
      expect(await holdersOf(invalid)).toEqual([ids.editorB]);
    });

    it("cannot be used by an outsider to remove a real lock", async () => {
      const page = await newPage();
      await hold("a1", page);
      const where = `/api/pages?where[id][equals]=${page}&locale=en`;
      for (const person of ["editorB", "adminB"] as const) {
        await rest(where, {
          token: tokens[person],
          method: "PATCH",
          headers: json,
          body: JSON.stringify({ title: "Outsider", _status: "published" }),
        });
        await rest(where, { token: tokens[person], method: "DELETE" });
      }
      await rest(where, { apiKey, method: "DELETE" });
      await rest(where, { method: "DELETE" });
      expect(await holdersOf(page)).toEqual([ids.a1]);
      expect((await save("a2", page)).status).toBe(423);
    });

    it("refuses API tokens and anonymous callers on the lock API", async () => {
      const page = await newPage();
      const lock = await hold("a1", page);
      for (const caller of [{ apiKey }, {}]) {
        for (const method of ["GET", "PATCH", "DELETE"]) {
          const response = await rest(`/api/${LOCKS}/${lock}`, {
            ...caller,
            method,
            headers: json,
            body:
              method === "PATCH"
                ? JSON.stringify({
                    user: { relationTo: "users", value: ids.a2 },
                  })
                : undefined,
          });
          expect(DENIED, method).toContain(response.status);
        }
      }
      expect(await holdersOf(page)).toEqual([ids.a1]);
    });

    it("keeps the language fallback the caller asked for", async () => {
      const page = await newPage();
      const translation = await rest(
        `/api/pages/${page}?locale=fa&draft=true`,
        {
          token: tokens.a1,
          method: "PATCH",
          headers: json,
          body: JSON.stringify({
            title: "عنوان",
            seo: { metaTitle: "فقط فارسی" },
            _status: "draft",
          }),
        },
      );
      expect(translation.status).toBe(200);
      const response = await rest(
        `/api/pages/${page}?locale=en&draft=true&fallback-locale=null&depth=0`,
        {
          token: tokens.a1,
          method: "PATCH",
          headers: json,
          body: JSON.stringify({ title: "English", _status: "draft" }),
        },
      );
      expect(response.status).toBe(200);
      const { doc } = (await response.json()) as {
        doc: { seo?: { metaTitle?: string | null } };
      };
      expect(doc.seo?.metaTitle ?? null).toBeNull();
    });
  });
});
