import { describe, expect, it } from "vitest";
import { readAccessFor } from "@/access/content";
import { mediaReadFor } from "@/access/media";
import {
  isApiToken,
  isSiteAdmin,
  isSiteEditor,
  isSuperAdmin,
  isUser,
  superAdminOnly,
} from "@/access/roles";

const superAdmin = {
  collection: "users",
  role: "super-admin",
  id: 1,
};
const siteAdmin = {
  collection: "users",
  role: "site-admin",
  id: 2,
  sites: [{ site: 10 }],
};
const siteEditor = {
  collection: "users",
  role: "site-editor",
  id: 3,
  sites: [{ site: 10 }],
};
const token = {
  collection: "api-tokens",
  id: 4,
  site: 10,
  active: true,
};
const inactiveToken = { ...token, active: false };

describe("role helpers", () => {
  it("identifies each actor kind", () => {
    expect(isSuperAdmin(superAdmin)).toBe(true);
    expect(isSiteAdmin(siteAdmin)).toBe(true);
    expect(isSiteEditor(siteEditor)).toBe(true);
    expect(isUser(siteEditor)).toBe(true);
    expect(isApiToken(token)).toBe(true);
    expect(isUser(token)).toBe(false);
  });
});

describe("disabled users", () => {
  const disabled = [superAdmin, siteAdmin, siteEditor].map((user) => ({
    ...user,
    active: false,
  }));

  it.each(disabled)("gives a disabled $role no role at all", (user) => {
    expect(isUser(user)).toBe(false);
    expect(isSuperAdmin(user)).toBe(false);
    expect(isSiteAdmin(user)).toBe(false);
    expect(isSiteEditor(user)).toBe(false);
    expect(superAdminOnly({ req: { user } })).toBe(false);
    expect(readAccessFor(user)).toBe(false);
    expect(mediaReadFor(user, false)).toBe(false);
  });

  it("treats a missing active flag as enabled", () => {
    expect(isSuperAdmin(superAdmin)).toBe(true);
    expect(isSuperAdmin({ ...superAdmin, active: null })).toBe(true);
    expect(superAdminOnly({ req: { user: superAdmin } })).toBe(true);
  });
});

describe("content read access", () => {
  it("denies anonymous readers", () => {
    expect(readAccessFor(null)).toBe(false);
  });

  it("lets admin users through so the tenant plugin can scope them", () => {
    expect(readAccessFor(superAdmin)).toBe(true);
    expect(readAccessFor(siteAdmin)).toBe(true);
    expect(readAccessFor(siteEditor)).toBe(true);
  });

  it("scopes an API token to its site and published documents", () => {
    expect(readAccessFor(token, { drafts: true })).toEqual({
      and: [{ site: { equals: 10 } }, { _status: { equals: "published" } }],
    });
    expect(readAccessFor(token)).toEqual({
      and: [{ site: { equals: 10 } }],
    });
  });

  it("denies an inactive token", () => {
    expect(readAccessFor(inactiveToken, { drafts: true })).toBe(false);
  });
});

describe("media read access", () => {
  it("allows public file reads", () => {
    expect(mediaReadFor(null, true)).toBe(true);
  });

  it("denies anonymous record reads", () => {
    expect(mediaReadFor(null, false)).toBe(false);
  });

  it("scopes token record reads to the bound site", () => {
    expect(mediaReadFor(token, false)).toEqual({ site: { equals: 10 } });
  });
});

describe("deactivated site", () => {
  const token = { collection: "api-tokens", id: 1, site: 10, active: true };

  it("refuses its API tokens outright rather than returning nothing", () => {
    expect(readAccessFor(token, { siteActive: false })).toBe(false);
    expect(readAccessFor(token, { drafts: true, siteActive: false })).toBe(
      false,
    );
    expect(mediaReadFor(token, false, false)).toBe(false);
  });

  it("leaves admin users and public files alone", () => {
    const superAdmin = { collection: "users", id: 1, role: "super-admin" };
    expect(readAccessFor(superAdmin, { siteActive: false })).toBe(true);
    expect(mediaReadFor(superAdmin, false, false)).toBe(true);
    expect(mediaReadFor(null, true, false)).toBe(true);
  });
});
