import type { Access, Where } from "payload";
import {
  hasRole,
  isApiToken,
  isInactive,
  isUser,
  type AccessUser,
  type Role,
} from "./roles";
import { tokenSiteId } from "./siteScope";

const ADMINS: readonly Role[] = ["super-admin", "site-admin"];
const ALL: readonly Role[] = ["super-admin", "site-admin", "site-editor"];

export type ContentAccessOptions = {
  /** Collection has versions/drafts: tokens only see `_status: published`. */
  drafts?: boolean;
  /** Roles allowed to create/update. Default: all roles. */
  write?: readonly Role[];
  /** Roles allowed to delete. Default: super-admin and site-admin. */
  remove?: readonly Role[];
};

/**
 * Pure helper so it can be unit-tested: the `Where`/boolean a given user
 * receives when reading a site-scoped collection.
 */
export function readAccessFor(
  user: AccessUser,
  options: { drafts?: boolean } = {},
): boolean | Where {
  if (!user) return false;
  if (isInactive(user)) return false;
  if (isApiToken(user)) {
    const site = tokenSiteId(user);
    if (site === null) return false;
    const and: Where[] = [{ site: { equals: site } }];
    if (options.drafts) and.push({ _status: { equals: "published" } });
    return { and };
  }
  // Admin users: the multi-tenant plugin adds `site in user.sites`.
  return isUser(user);
}

export function makeContentAccess(options: ContentAccessOptions = {}) {
  const write = options.write ?? ALL;
  const remove = options.remove ?? ADMINS;

  const read: Access = ({ req }) =>
    readAccessFor(req.user as AccessUser, { drafts: options.drafts });
  const create: Access = ({ req }) =>
    !isInactive(req.user as AccessUser) &&
    hasRole(req.user as AccessUser, write);
  const update: Access = create;
  const del: Access = ({ req }) =>
    !isInactive(req.user as AccessUser) &&
    hasRole(req.user as AccessUser, remove);
  const readVersions: Access = ({ req }) =>
    !isInactive(req.user as AccessUser) && isUser(req.user as AccessUser);
  const unlock: Access = ({ req }) =>
    !isInactive(req.user as AccessUser) && isUser(req.user as AccessUser);

  return { read, create, update, delete: del, readVersions, unlock };
}

export const denyAll: Access = () => false;
