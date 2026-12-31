import type { CollectionConfig } from "payload";
import {
  mediaCreate,
  mediaDelete,
  mediaRead,
  mediaUnlock,
  mediaUpdate,
} from "@/access/media";
import { body, media } from "@/fields/contentModel";
import { publicationFields } from "@/fields/publication";
import { env } from "@/env";
import {
  planLocalMediaWrite,
  publishLocalMedia,
  retireLocalMedia,
} from "@/hooks/localMediaWrites";
import { setMediaPrefix } from "@/hooks/setMediaPrefix";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";

export const Media: CollectionConfig = {
  slug: "media",
  labels: { singular: "Media", plural: "Media" },
  admin: {
    useAsTitle: "filename",
    defaultColumns: ["filename", "alt", "mimeType", "languages"],
    description: {
      en: `Maximum file size: ${env.MEDIA_MAX_FILE_BYTES.toLocaleString("en")} bytes.`,
      fa: `حداکثر اندازهٔ فایل: ${env.MEDIA_MAX_FILE_BYTES.toLocaleString("fa")} بایت.`,
    },
  },
  access: {
    read: mediaRead,
    create: mediaCreate,
    update: mediaUpdate,
    delete: mediaDelete,
    readVersions: () => false,
    unlock: mediaUnlock,
  },
  hooks: {
    beforeOperation: [setMediaPrefix, forcePublishedForTokens],
    beforeChange: [planLocalMediaWrite],
    afterChange: [publishLocalMedia],
    afterDelete: [retireLocalMedia],
  },
  upload: {
    focalPoint: true,
    adminThumbnail: "thumb",
    mimeTypes: [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/avif",
      "application/pdf",
      "video/mp4",
    ],
    imageSizes: [
      { name: "thumb", width: 400 },
      { name: "card", width: 960 },
      {
        name: "og",
        width: 1200,
        height: 630,
        position: "centre",
        fit: "cover",
      },
    ],
  },
  fields: [
    { name: "decorative", type: "checkbox", defaultValue: false },
    { name: "alt", type: "text", localized: true, maxLength: 500 },
    { name: "caption", type: "text", localized: true, maxLength: 1000 },
    { name: "credit", type: "text", localized: true },
    media("poster", "image"),
    body("transcript", 100_000),
    ...publicationFields,
  ],
};
