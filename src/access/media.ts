import type { Access, Where } from "payload";
import {
  hasRole,
  isApiToken,
  isInactive,
  isUser,
  type AccessUser,
} from "./roles";
import { tokenSiteIsActive } from "./content";
import { tokenSiteId } from "./siteScope";

/**
 * Media records are protected; media FILES are public.
 * `isReadingStaticFile` is set by Payload for `/api/media/file/<name>`.
 */
export function mediaReadFor(
  user: AccessUser,
  isReadingStaticFile?: boolean,
  siteActive = true,
): boolean | Where {
  if (isReadingStaticFile) return true;
  if (!user) return false;
  if (isInactive(user)) return false;
  if (isApiToken(user)) {
    const site = tokenSiteId(user);
    if (site === null || !siteActive) return false;
    return { site: { equals: site } };
  }
  return isUser(user); // plugin adds `site in user.sites` for non-super-admins
}

export const mediaRead: Access = ({ req, isReadingStaticFile }) => {
  const user = req.user as AccessUser;
  if (isReadingStaticFile || !isApiToken(user)) {
    return mediaReadFor(user, isReadingStaticFile);
  }
  return tokenSiteIsActive(req).then((siteActive) =>
    mediaReadFor(user, false, siteActive),
  );
};

export const mediaCreate: Access = ({ req }) =>
  !isInactive(req.user as AccessUser) &&
  hasRole(req.user as AccessUser, ["super-admin", "site-admin", "site-editor"]);
export const mediaUpdate: Access = mediaCreate;
export const mediaDelete: Access = ({ req }) =>
  !isInactive(req.user as AccessUser) &&
  hasRole(req.user as AccessUser, ["super-admin", "site-admin"]);
export const mediaUnlock: Access = ({ req }) =>
  !isInactive(req.user as AccessUser) && isUser(req.user as AccessUser);
