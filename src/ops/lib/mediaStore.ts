/**
 * Where uploaded files live: a folder, or one bucket of an S3-compatible
 * service. A backup reads it, a restore writes an empty one.
 */
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import type { Env } from "../../env";
import { assertSafeKey, listFiles } from "./manifest";

export type StoredFile = {
  size: number;
  modifiedAt: number;
  type: string | null;
};

export type MediaStore = {
  kind: "local" | "s3";
  /** For messages to the operator. */
  where: string;
  /** Every key in the store. */
  list: () => Promise<string[]>;
  /** `null` when there is no such file. */
  head: (key: string) => Promise<StoredFile | null>;
  read: (key: string) => Promise<Readable>;
  write: (key: string, source: string, type: string | null) => Promise<void>;
  /** Removes what an interrupted `write` of these keys may have left. */
  cleanUp: (keys: readonly string[]) => Promise<void>;
};

type MediaRecord = {
  filename: string;
  prefix: string | null;
  objectKey: string | null;
};

/** The same normalisation the storage adapter applies to stored prefixes. */
function cleanPrefix(value: string): string {
  return value
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");
}

/**
 * The key of a file of a media record. On disk, files lie side by side under
 * their unique names. On S3 they are under the folder the record stores, or
 * under the instance's prefix when it stores none.
 */
export function mediaKey(
  record: MediaRecord,
  kind: MediaStore["kind"],
  instancePrefix: string,
): string {
  if (record.filename.includes("/")) {
    throw new Error(`Unsafe media filename: ${record.filename}`);
  }
  if (kind === "local") return assertSafeKey(record.filename);
  const folder = cleanPrefix(
    [record.prefix, record.objectKey].filter(Boolean).join("/"),
  );
  return assertSafeKey(
    `${folder || cleanPrefix(instancePrefix)}/${record.filename}`,
  );
}

const temporaryName = (key: string) =>
  `.restore-partial-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;

export function localStore(root: string): MediaStore {
  const file = (key: string) => path.join(root, assertSafeKey(key));
  const temporary = (key: string) =>
    path.join(path.dirname(file(key)), temporaryName(key));
  const missing = (error: unknown) =>
    (error as NodeJS.ErrnoException).code === "ENOENT";
  return {
    kind: "local",
    where: root,
    list: async () => {
      try {
        return await listFiles(root);
      } catch (error) {
        if (missing(error)) return [];
        throw error;
      }
    },
    head: async (key) => {
      try {
        const info = await lstat(file(key));
        if (!info.isFile()) throw new Error(`Not a regular file: ${key}`);
        return { size: info.size, modifiedAt: info.mtimeMs, type: null };
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    read: async (key) => createReadStream(file(key)),
    write: async (key, source) => {
      await mkdir(path.dirname(file(key)), { recursive: true });
      await copyFile(source, temporary(key));
      await rename(temporary(key), file(key));
    },
    cleanUp: async (keys) => {
      for (const key of keys) await rm(temporary(key), { force: true });
    },
  };
}

/** S3 errors often name nothing: a refused HEAD arrives as "UnknownError". */
function explained(error: unknown, action: string): Error {
  const { name, $metadata } = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const status = $metadata?.httpStatusCode;
  return new Error(
    `Storage could not ${action} (${name ?? "error"}${status ? `, HTTP ${status}` : ""}). Check the endpoint, the bucket and what the key may do.`,
    { cause: error },
  );
}

export function s3Store(client: S3Client, bucket: string): MediaStore {
  const doing = async <T>(action: string, work: () => Promise<T>) => {
    try {
      return await work();
    } catch (error) {
      throw explained(error, action);
    }
  };
  return {
    kind: "s3",
    where: `bucket ${bucket}`,
    list: () =>
      doing(`list bucket ${bucket}`, async () => {
        const keys: string[] = [];
        let token: string | undefined;
        do {
          const page = await client.send(
            new ListObjectsV2Command({
              Bucket: bucket,
              ContinuationToken: token,
            }),
          );
          for (const object of page.Contents ?? []) keys.push(object.Key!);
          token = page.NextContinuationToken;
        } while (token);
        return keys.sort();
      }),
    head: async (key) => {
      try {
        const result = await client.send(
          new HeadObjectCommand({ Bucket: bucket, Key: assertSafeKey(key) }),
        );
        return {
          size: result.ContentLength ?? -1,
          modifiedAt: result.LastModified?.getTime() ?? Number.NaN,
          type: result.ContentType ?? null,
        };
      } catch (error) {
        if ((error as { name?: string }).name === "NotFound") return null;
        throw explained(error, `look up ${key} in bucket ${bucket}`);
      }
    },
    read: (key) =>
      doing(`read ${key} from bucket ${bucket}`, async () => {
        const result = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: assertSafeKey(key) }),
        );
        return result.Body as Readable;
      }),
    write: async (key, source, type) => {
      const { size } = await lstat(source);
      await doing(`write ${key} to bucket ${bucket}`, () =>
        client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: assertSafeKey(key),
            Body: createReadStream(source),
            ContentLength: size,
            ContentType: type ?? undefined,
          }),
        ),
      );
    },
    // An object appears only once its upload is complete.
    cleanUp: async () => {},
  };
}

/** The store this process is configured for. */
export function configuredStore(env: Env): MediaStore {
  if (!env.MEDIA_STORAGE_BUCKET) return localStore(path.resolve("media"));
  return s3Store(
    new S3Client({
      endpoint: env.MEDIA_STORAGE_ENDPOINT,
      region: env.MEDIA_STORAGE_REGION,
      forcePathStyle: env.MEDIA_STORAGE_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.MEDIA_STORAGE_ACCESS_KEY_ID!,
        secretAccessKey: env.MEDIA_STORAGE_SECRET_ACCESS_KEY!,
      },
    }),
    env.MEDIA_STORAGE_BUCKET,
  );
}
