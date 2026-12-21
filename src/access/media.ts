import type { Access, Where } from "payload";
import {
  hasRole,
  isApiToken,
  isInactive,
  isUser,
  type AccessUser,
} from "./roles";
import { tokenSiteId } from "./siteScope";

/**
 * Media records are protected; media FILES are public.
 * `isReadingStaticFile` is set by Payload for `/api/media/file/<name>`.
 */
export function mediaReadFor(
  user: AccessUser,
  isReadingStaticFile?: boolean,
): boolean | Where {
  if (isReadingStaticFile) return true;
  if (!user) return false;
  if (isInactive(user)) return false;
  if (isApiToken(user)) {
    const site = tokenSiteId(user);
    return site === null ? false : { site: { equals: site } };
  }
  return isUser(user); // plugin adds `site in user.sites` for non-super-admins
}

export const mediaRead: Access = ({ req, isReadingStaticFile }) =>
  mediaReadFor(req.user as AccessUser, isReadingStaticFile);

export const mediaCreate: Access = ({ req }) =>
  !isInactive(req.user as AccessUser) &&
  hasRole(req.user as AccessUser, ["super-admin", "site-admin", "site-editor"]);
export const mediaUpdate: Access = mediaCreate;
export const mediaDelete: Access = ({ req }) =>
  !isInactive(req.user as AccessUser) &&
  hasRole(req.user as AccessUser, ["super-admin", "site-admin"]);
export const mediaUnlock: Access = ({ req }) =>
  !isInactive(req.user as AccessUser) && isUser(req.user as AccessUser);
