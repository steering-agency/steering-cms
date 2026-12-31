import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { createPreviewToken } from "@/lib/preview/token";
import { getSiteSecrets } from "@/lib/siteSecrets";
import { API, getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";
const suffix = Date.now();
const json = { "Content-Type": "application/json" };

type Role = "super-admin" | "site-admin" | "site-editor";
const ROLES: Role[] = ["super-admin", "site-admin", "site-editor"];

const COLLECTIONS = [
  "sites",
  "users",
  "api-tokens",
  "media",
  "pages",
  "posts",
  "projects",
  "redirects",
  "site-settings",
  "navigation",
  "footer",
  "payload-jobs",
  "payload-locked-documents",
];

describe("disabled users", () => {
  let payload: Payload;
  let siteId: number;
  let pageId: number;
  let rootToken: string;
  let counter = 0;

  async function createUser(role: Role) {
    const email = `disabled-${role}-${suffix}-${++counter}@example.com`;
    const user = await payload.create({
      collection: "users",
      data: {
        email,
        password,
        role,
        sites: role === "super-admin" ? [] : [{ site: siteId }],
      },
      overrideAccess: true,
    });
    return { id: user.id, email, token: await login(payload, email, password) };
  }

  const setActive = async (id: number, active: boolean) => {
    const response = await rest(`/api/users/${id}`, {
      token: rootToken,
      method: "PATCH",
      headers: json,
      body: JSON.stringify({ active }),
    });
    expect(response.status, `set active=${active}`).toBe(200);
  };

  const stored = (id: number) =>
    payload.db.findOne<{
      id: number;
      active?: boolean | null;
      sessions?: unknown[] | null;
    }>({ collection: "users", where: { id: { equals: id } } });

  /**
   * An account disabled before this fix: `active` is false but the session
   * records are still there. Written through the adapter so no hook runs.
   */
  const disableKeepingSessions = async (id: number) => {
    const doc = await stored(id);
    await payload.db.updateOne({
      collection: "users",
      id,
      data: { ...doc, active: false },
    });
    expect((await stored(id))?.sessions?.length).toBeGreaterThan(0);
  };

  const me = async (token: string) =>
    (
      (await (await rest("/api/users/me", { token })).json()) as {
        user: { id: number } | null;
      }
    ).user;

  /** True when the admin panel sends the visitor away instead of rendering. */
  async function adminRefuses(token: string): Promise<boolean> {
    const response = await fetch(`${API}/admin/collections/pages`, {
      redirect: "manual",
      headers: { Authorization: `JWT ${token}` },
    });
    const away = /\/admin\/(login|unauthorized)/;
    if (response.status >= 300 && response.status < 400) {
      return away.test(response.headers.get("location") ?? "");
    }
    const body = await response.text();
    return /NEXT_REDIRECT;[^"]*\/admin\/(login|unauthorized)/.test(body);
  }

  async function expectRefused(token: string) {
    for (const slug of COLLECTIONS) {
      const response = await rest(`/api/${slug}`, { token });
      expect([401, 403], `GET /api/${slug}`).toContain(response.status);
    }
    expect(
      (await rest("/api/pages/versions", { token })).status,
      "versions",
    ).toBe(403);
    for (const [path, body] of [
      ["/api/sites", { name: "x", slug: `x-${suffix}` }],
      ["/api/api-tokens", { name: "x", site: siteId }],
      ["/api/pages", { title: "x", slug: `x-${suffix}`, site: siteId }],
    ] as const) {
      const response = await rest(path, {
        token,
        method: "POST",
        headers: json,
        body: JSON.stringify(body),
      });
      expect([401, 403], `POST ${path}`).toContain(response.status);
    }
    expect([401, 403], "jobs run").toContain(
      (await rest("/api/payload-jobs/run", { token })).status,
    );
    expect([401, 403], "refresh").toContain(
      (await rest("/api/users/refresh-token", { token, method: "POST" }))
        .status,
    );
    expect(await adminRefuses(token), "admin panel").toBe(true);
  }

  beforeAll(async () => {
    payload = await getTestPayload();
    const site = await payload.create({
      collection: "sites",
      data: {
        name: "Disabled",
        slug: `disabled-${suffix}`,
        locales: ["fa", "en"],
        defaultLocale: "en",
      },
      overrideAccess: true,
    });
    siteId = site.id;
    pageId = (
      await payload.create({
        collection: "pages",
        locale: "en",
        data: {
          title: "Disabled page",
          slug: `disabled-page-${suffix}`,
          site: siteId,
          _status: "published",
        },
        overrideAccess: true,
      })
    ).id;
    rootToken = (await createUser("super-admin")).token;
  }, 120_000);

  describe.each(ROLES)("a disabled %s", (role) => {
    it("loses the existing session everywhere", async () => {
      const user = await createUser(role);
      expect((await me(user.token))?.id).toBe(user.id);
      expect((await rest("/api/pages", { token: user.token })).status).toBe(
        200,
      );
      expect(await adminRefuses(user.token)).toBe(false);

      await setActive(user.id, false);

      expect((await stored(user.id))?.sessions ?? []).toHaveLength(0);
      expect(await me(user.token)).toBeNull();
      await expectRefused(user.token);
    });

    it("does not get the old session back when reactivated", async () => {
      const user = await createUser(role);
      await setActive(user.id, false);
      await setActive(user.id, true);

      expect(await me(user.token)).toBeNull();
      const fresh = await login(payload, user.email, password);
      expect((await me(fresh))?.id).toBe(user.id);
      expect((await rest("/api/pages", { token: fresh })).status).toBe(200);
    });

    it("is refused even when an old session record remains", async () => {
      const user = await createUser(role);
      await disableKeepingSessions(user.id);

      for (const slug of ["sites", "users", "pages", "media", "redirects"]) {
        const response = await rest(`/api/${slug}`, { token: user.token });
        expect([401, 403], `GET /api/${slug}`).toContain(response.status);
      }
      expect([401, 403], "jobs run").toContain(
        (await rest("/api/payload-jobs/run", { token: user.token })).status,
      );
      expect([401, 403], "refresh").toContain(
        (
          await rest("/api/users/refresh-token", {
            token: user.token,
            method: "POST",
          })
        ).status,
      );
      expect(await adminRefuses(user.token), "admin panel").toBe(true);

      await setActive(user.id, true);
      expect(await me(user.token), "after reactivation").toBeNull();
    });
  });

  it("gives a disabled user no access through password reset", async () => {
    const user = await createUser("site-editor");
    await setActive(user.id, false);
    const resetToken = await payload.forgotPassword({
      collection: "users",
      data: { email: user.email },
      disableEmail: true,
    });
    const response = await rest("/api/users/reset-password", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ token: resetToken, password: `${password}-new` }),
    });
    expect(response.status).toBe(403);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect((await stored(user.id))?.sessions ?? []).toHaveLength(0);
    for (const attempt of [password, `${password}-new`]) {
      await expect(login(payload, user.email, attempt)).rejects.toThrow();
    }
  });

  // Known limitation: a preview link is a signed token, not a session.
  it("leaves an already issued preview link valid until it expires", async () => {
    const user = await createUser("site-editor");
    const secrets = await getSiteSecrets(payload, siteId);
    const issue = (exp: number) =>
      createPreviewToken(
        {
          v: 1,
          site: secrets!.slug,
          collection: "pages",
          id: pageId,
          slug: null,
          locale: "fa",
          exp,
        },
        secrets!.previewSecret!,
      );
    const open = (token: string) =>
      rest(`/api/preview-content/pages/${pageId}?locale=fa`, {
        headers: { "X-Preview-Token": token },
      });
    const now = Math.floor(Date.now() / 1000);
    const link = issue(now + 600);
    await setActive(user.id, false);
    expect((await open(link)).status).toBe(200);
    expect((await open(issue(now - 1))).status).toBe(401);
  });
});
