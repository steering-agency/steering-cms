import { describe, expect, it } from "vitest";
import { readAccessFor } from "@/access/content";
import { mediaReadFor } from "@/access/media";
import {
  isApiToken,
  isSiteAdmin,
  isSiteEditor,
  isSuperAdmin,
  isUser,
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
