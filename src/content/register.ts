import type { SanitizedConfig } from "payload";
import { isolateMediaFiles } from "@/hooks/localMediaWrites";
import { languageActions } from "@/endpoints/languageActions";
import { protectOwnership, protectReferences } from "./ownership";
import {
  abortInvalidBulk,
  checkPublication,
  preparePublication,
  protectRemoval,
} from "./publication";
import { usesLanguages } from "./state";
import { enforceTokenQuery, maskTokenRead } from "./tokenReads";
import { prepareWrite } from "./writeState";

export function registerContentWorkflows(config: SanitizedConfig) {
  for (const collection of config.collections) {
    const guarded = usesLanguages(collection.slug);
    if (!guarded && collection.slug !== "redirects") continue;

    const { hooks } = collection;
    // Existing request guards and the draft-only version guard run first.
    hooks.beforeOperation.push(enforceTokenQuery, prepareWrite);
    if (collection.slug === "media")
      hooks.beforeOperation.push(isolateMediaFiles);
    hooks.beforeChange.unshift(protectOwnership, preparePublication);
    hooks.afterChange.unshift(protectReferences, checkPublication);
    hooks.beforeDelete.unshift(protectRemoval);
    hooks.afterOperation.push(abortInvalidBulk);

    // Decide translation visibility before Payload flattens or populates the response.
    hooks.beforeRead.unshift(maskTokenRead);
    if (guarded) {
      const components = (collection.admin.components ??= {});
      const edit = (components.edit ??= {});
      edit.beforeDocumentControls = [
        ...(edit.beforeDocumentControls ?? []),
        "@/admin/LanguageControls#LanguageControls",
      ];
      if (collection.versions?.drafts) {
        edit.PublishButton = "@/admin/PublishContent#PublishContent";
      }
    }
    if (guarded && collection.endpoints !== false) {
      collection.endpoints.unshift(...languageActions);
    }
  }
}
