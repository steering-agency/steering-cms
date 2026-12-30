"use client";

import type { HeadingFeatureProps } from "@payloadcms/richtext-lexical";
import {
  HeadingFeatureClient,
  createClientFeature,
} from "@payloadcms/richtext-lexical/client";

/**
 * Payload's heading feature offering levels 2 and 3, without its one plugin:
 * that turns every other level into level 3 as soon as a body is edited. The
 * level stays as it is, and the server refuses a save that adds one.
 */
export const ArticleHeadingFeatureClient =
  createClientFeature<HeadingFeatureProps>((args) => {
    // The props carry the feature's key and order, which Payload set.
    const { feature } = HeadingFeatureClient({
      ...args.props,
      enabledHeadingSizes: ["h2", "h3"],
    });
    const offered = typeof feature === "function" ? feature(args) : feature!;
    return { ...offered, plugins: [] };
  });
