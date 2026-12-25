import type { CollectionConfig } from "payload";
import {
  mediaCreate,
  mediaDelete,
  mediaRead,
  mediaUnlock,
  mediaUpdate,
} from "@/access/media";
import { setMediaPrefix } from "@/hooks/setMediaPrefix";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";

export const Media: CollectionConfig = {
  slug: "media",
  labels: { singular: "Media", plural: "Media" },
  admin: {
    useAsTitle: "filename",
    defaultColumns: ["filename", "alt", "mimeType"],
  },
  access: {
    read: mediaRead,
    create: mediaCreate,
    update: mediaUpdate,
    delete: mediaDelete,
    readVersions: () => false,
    unlock: mediaUnlock,
  },
  hooks: { beforeOperation: [setMediaPrefix, forcePublishedForTokens] },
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
    {
      name: "alt",
      type: "text",
      localized: true,
      admin: { description: "Required for images." },
      validate: (
        value: string | null | undefined,
        { siblingData }: { siblingData?: unknown },
      ) => {
        const mime = (siblingData as { mimeType?: string } | undefined)
          ?.mimeType;
        if (mime?.startsWith("image/") && !value) {
          return "Alt text is required for images.";
        }
        return true;
      },
    },
    { name: "caption", type: "text", localized: true },
    { name: "credit", type: "text", localized: true },
  ],
};
