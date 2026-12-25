import type { Access, PayloadRequest, Where } from "payload";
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
  options: { drafts?: boolean; siteActive?: boolean } = {},
): boolean | Where {
  if (!user) return false;
  if (isInactive(user)) return false;
  if (isApiToken(user)) {
    const site = tokenSiteId(user);
    // Refused outright (403) for a deactivated site, so a frontend keeps the
    // pages it has instead of publishing an empty list.
    if (site === null || options.siteActive === false) return false;
    const and: Where[] = [{ site: { equals: site } }];
    if (options.drafts) and.push({ _status: { equals: "published" } });
    return { and };
  }
  // Admin users: the multi-tenant plugin adds `site in user.sites`.
  return isUser(user);
}

/** Whether the token's site exists and has not been deactivated. */
export async function tokenSiteIsActive(req: PayloadRequest): Promise<boolean> {
  const id = tokenSiteId(req.user as AccessUser);
  if (id === null) return false;
  // Without `req`: a nested query would reset this request's fallback locale.
  const site = await req.payload.findByID({
    collection: "sites",
    id,
    depth: 0,
    disableErrors: true,
    overrideAccess: true,
  });
  return Boolean(site && site.active !== false);
}

export function makeContentAccess(options: ContentAccessOptions = {}) {
  const write = options.write ?? ALL;
  const remove = options.remove ?? ADMINS;

  const read: Access = ({ req }) => {
    const user = req.user as AccessUser;
    const { drafts } = options;
    if (!isApiToken(user)) return readAccessFor(user, { drafts });
    return tokenSiteIsActive(req).then((siteActive) =>
      readAccessFor(user, { drafts, siteActive }),
    );
  };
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
