import {
  Forbidden,
  type CollectionBeforeChangeHook,
  type CollectionBeforeOperationHook,
} from "payload";
import { isInactive, type AccessUser } from "@/access/roles";

/**
 * Disabling an account ends all of its sessions. The check on `originalDoc`
 * also clears leftovers when an account that was already disabled is edited or
 * re-enabled, so an old session never comes back to life.
 */
export const revokeSessionsOfDisabledUser: CollectionBeforeChangeHook = ({
  data,
  operation,
  originalDoc,
}) => {
  if (operation !== "update") return data;
  if (data.active !== false && originalDoc?.active !== false) return data;
  return { ...data, sessions: [] };
};

/** Session refresh runs no access function, so it needs its own check. */
export const refuseRefreshWhenDisabled: CollectionBeforeOperationHook = ({
  args,
  operation,
  req,
}) => {
  if (operation === "refresh" && isInactive(req.user as AccessUser)) {
    throw new Forbidden(req.t);
  }
  return args;
};
