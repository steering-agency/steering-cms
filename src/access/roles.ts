export const ROLES = ["super-admin", "site-admin", "site-editor"] as const;
export type Role = (typeof ROLES)[number];

/** Minimal structural view of `req.user` (admin user or API token). */
export type AccessUser =
  | {
      id?: number | string;
      collection?: string;
      role?: Role | string | null;
      sites?: { site?: unknown }[] | null;
      site?: unknown;
      active?: boolean | null;
    }
  | null
  | undefined;

/**
 * An admin-panel user who has not been disabled. Every role helper builds on
 * this, so a disabled account holds no role.
 */
export const isUser = (user: AccessUser): boolean =>
  Boolean(user) && user?.collection === "users" && user?.active !== false;

export const isApiToken = (user: AccessUser): boolean =>
  Boolean(user) && user?.collection === "api-tokens";

export const isSuperAdmin = (user: AccessUser): boolean =>
  isUser(user) && user?.role === "super-admin";

export const isSiteAdmin = (user: AccessUser): boolean =>
  isUser(user) && user?.role === "site-admin";

export const isSiteEditor = (user: AccessUser): boolean =>
  isUser(user) && user?.role === "site-editor";

export const hasRole = (user: AccessUser, roles: readonly Role[]): boolean =>
  isUser(user) && roles.includes(user?.role as Role);

export const superAdminOnly = ({ req }: { req: { user?: unknown } }) =>
  isSuperAdmin(req.user as AccessUser);

export const isInactive = (user: AccessUser): boolean =>
  Boolean(user) && user?.active === false;
