import {
  HeadingFeature,
  createServerFeature,
} from "@payloadcms/richtext-lexical";

/**
 * The headings of page and post bodies: the editor offers levels 2 and 3, and
 * leaves the level of a stored heading alone. Payload validates a heading
 * against the server's levels, so all of them are enabled here; which a save
 * may hold is `checkRichText`'s decision.
 */
export const ArticleHeadingFeature = createServerFeature({
  key: "heading",
  feature: async (args) => {
    const { feature } = HeadingFeature();
    const every = typeof feature === "function" ? await feature(args) : feature;
    return {
      ...every,
      ClientFeature:
        "@/fields/articleHeading.client#ArticleHeadingFeatureClient",
    };
  },
});
