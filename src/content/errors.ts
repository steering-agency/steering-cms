import {
  ValidationError,
  type CollectionSlug,
  type PayloadRequest,
} from "payload";
import type { ContentIssue } from "@/blocks/validation";

export const NOT_ALLOWED = "You do not have permission to make this change.";

export function refuseContent(
  req: PayloadRequest,
  collection: CollectionSlug,
  issues: ContentIssue[],
  locale?: string,
): never {
  throw new ValidationError(
    {
      collection,
      errors: issues.map(({ path, message }) => ({
        path,
        message: locale ? `${locale}: ${message}` : message,
      })),
    },
    req.t,
  );
}
