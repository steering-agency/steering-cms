import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { s3Storage, type S3StorageOptions } from "@payloadcms/storage-s3";
import {
  APIError,
  type CollectionBeforeChangeHook,
  type Plugin,
  type UploadConfig,
} from "payload";
import { mainRow } from "@/content/state";
import { object, type ContentData } from "@/content/values";
import { snapshotOf } from "@/content/writeState";
import { afterTransaction } from "@/lib/transactionIntegrity";
import { mediaKey } from "@/ops/lib/mediaStore";

const PART_SIZE = 50 * 1024 * 1024;

const useNewObjectFolder: CollectionBeforeChangeHook = ({ data, req }) =>
  req.file ? { ...data, _objectKey: randomUUID() } : data;

type FileHandler = NonNullable<UploadConfig["handlers"]>[number];

/** The file endpoint has already checked access to the bytes. Supply its
 * storage adapter with the committed record when that check allowed all files.
 */
function resolvePublicFile(
  handler: FileHandler,
  sizes: NonNullable<UploadConfig["imageSizes"]>,
): FileHandler {
  return async (req, args) => {
    if (args.doc)
      return (await handler(req, args)) ?? new Response(null, { status: 404 });
    const { filename } = args.params;
    const record = await req.payload.db.findOne({
      collection: "media",
      req,
      select: { prefix: true, _objectKey: true },
      where: {
        or: [
          { filename: { equals: filename } },
          ...sizes.map(({ name }) => ({
            [`sizes.${name}.filename`]: { equals: filename },
          })),
        ],
      },
    });
    if (!record) return new Response(null, { status: 404 });
    return (
      (await handler(req, { ...args, doc: record })) ??
      new Response(null, { status: 404 })
    );
  };
}

export function transactionalCloudMedia(options: S3StorageOptions): Plugin {
  const storage = s3Storage(options);
  return async (config) => {
    const original = config.collections?.find(({ slug }) => slug === "media");
    const configured = await storage(config);
    const media = configured.collections?.find(({ slug }) => slug === "media");
    if (
      !media?.upload ||
      typeof media.upload !== "object" ||
      !media.upload.disableLocalStorage
    ) {
      return configured;
    }
    // The default S3 fallback tries a metadata read when no prefix is supplied.
    // The public file route must not need permission to read media metadata.
    const originalHandlers =
      typeof original?.upload === "object"
        ? (original.upload.handlers ?? [])
        : [];
    const sizes = media.upload.imageSizes ?? [];
    media.upload.handlers = media.upload.handlers?.map((handler) =>
      originalHandlers.includes(handler)
        ? handler
        : resolvePublicFile(handler, sizes),
    );
    const localChanges = original?.hooks?.afterChange ?? [];
    const localDeletes = original?.hooks?.afterDelete ?? [];
    const { hooks = {} } = media;
    const [upload, ...otherUploads] = (hooks.afterChange ?? []).filter(
      (hook) => !localChanges.includes(hook),
    );
    const [remove, ...otherDeletes] = (hooks.afterDelete ?? []).filter(
      (hook) => !localDeletes.includes(hook),
    );
    if (!upload || !remove || otherUploads.length || otherDeletes.length) {
      throw new Error("The configured media storage hooks have changed.");
    }

    const { bucket: Bucket, acl: ACL } = options;
    const client = new S3Client(options.config);
    const collection = options.collections.media;
    const prefix =
      typeof collection === "object" ? (collection.prefix ?? "") : "";
    const keyOf = (record: ContentData, filename: string) =>
      mediaKey(
        {
          filename,
          prefix: typeof record.prefix === "string" ? record.prefix : null,
          objectKey:
            typeof record._objectKey === "string" ? record._objectKey : null,
        },
        "s3",
        prefix,
      );
    async function removeFiles(record: ContentData) {
      const names = [
        record.filename,
        ...Object.values(object(record.sizes)).map(
          (size) => object(size).filename,
        ),
      ];
      const results = await Promise.allSettled(
        names.flatMap((name) =>
          typeof name === "string" && name
            ? [
                client.send(
                  new DeleteObjectCommand({ Bucket, Key: keyOf(record, name) }),
                ),
              ]
            : [],
        ),
      );
      const failed = results.filter((result) => result.status === "rejected");
      if (failed.length)
        throw new AggregateError(
          failed.map(({ reason }) => reason),
          "S3 media cleanup did not complete.",
        );
    }

    // Keep Payload's S3 read handler, URL fields and prefix validation. Replace
    // its combined upload/delete hook so the previous files survive rollback.
    media.hooks = {
      ...hooks,
      beforeChange: [...(hooks.beforeChange ?? []), useNewObjectFolder],
      afterChange: hooks.afterChange?.map((hook) =>
        hook === upload
          ? async ({ doc, operation, req }) => {
              const file = req.file;
              if (!file) return doc;
              const current = await mainRow(req, "media", doc.id);
              const previous =
                operation === "update" ? snapshotOf(req, doc.id).live : null;
              if (
                typeof current.filename !== "string" ||
                typeof current.mimeType !== "string" ||
                !current._objectKey ||
                current._objectKey === previous?._objectKey
              ) {
                throw new APIError(
                  "The media upload needs a new storage location.",
                  409,
                );
              }
              await afterTransaction(req, async (outcome) => {
                if (outcome === "committed" && previous)
                  await removeFiles(previous);
                if (outcome === "rolledBack") await removeFiles(current);
              });

              const source = {
                Bucket,
                ACL,
                Key: keyOf(current, current.filename),
                ContentType: current.mimeType,
                Body: file.tempFilePath
                  ? createReadStream(file.tempFilePath)
                  : file.data,
              };
              if (file.tempFilePath || file.data.length >= PART_SIZE) {
                await new Upload({
                  client,
                  params: source,
                  partSize: PART_SIZE,
                }).done();
              } else {
                await client.send(new PutObjectCommand(source));
              }
              // Keep uploads sequential so rollback cannot race a late derivative.
              for (const [name, value] of Object.entries(
                object(current.sizes),
              )) {
                const size = object(value);
                if (typeof size.filename !== "string" || !size.filename)
                  continue;
                const bytes = req.payloadUploadSizes?.[name];
                if (!bytes || typeof size.mimeType !== "string") {
                  throw new APIError(
                    "The media upload is missing a generated image.",
                    409,
                  );
                }
                await client.send(
                  new PutObjectCommand({
                    Bucket,
                    ACL,
                    Key: keyOf(current, size.filename),
                    ContentType: size.mimeType,
                    Body: bytes,
                  }),
                );
              }
              return doc;
            }
          : hook,
      ),
      afterDelete: hooks.afterDelete?.map((hook) =>
        hook === remove
          ? async ({ req, id, doc }) => {
              const record = snapshotOf(req, id).live;
              await afterTransaction(req, async (outcome) => {
                if (outcome === "committed") await removeFiles(record);
              });
              return doc;
            }
          : hook,
      ),
    };
    return configured;
  };
}
