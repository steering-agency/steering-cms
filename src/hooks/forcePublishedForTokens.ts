import type { CollectionBeforeOperationHook } from "payload";
import { isApiToken, type AccessUser } from "@/access/roles";

/** API tokens never see drafts, even with `?draft=true`. */
export const forcePublishedForTokens: CollectionBeforeOperationHook = ({
  args,
  operation,
  req,
}) => {
  if (!isApiToken(req.user as AccessUser)) return args;
  if (
    operation === "read" ||
    operation === "find" ||
    operation === "findByID"
  ) {
    return { ...args, draft: false };
  }
  return args;
};
