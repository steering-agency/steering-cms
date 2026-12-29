import { createServerFeature } from "@payloadcms/richtext-lexical";

/** No button or new formatting: only what is stored survives an edit. */
export const KeepStoredFormatsFeature = createServerFeature({
  key: "keepStoredFormats",
  feature: {
    ClientFeature:
      "@/fields/keepStoredFormats.client#KeepStoredFormatsFeatureClient",
  },
});
