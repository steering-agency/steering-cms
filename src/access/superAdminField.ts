import type { FieldAccess } from "payload";
import { isSuperAdmin, type AccessUser } from "./roles";

export const superAdminField: FieldAccess = ({ req }) =>
  isSuperAdmin(req.user as AccessUser);
