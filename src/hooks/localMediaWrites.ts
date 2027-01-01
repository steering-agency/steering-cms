import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionAfterDeleteHook,
  type CollectionBeforeChangeHook,
  type CollectionBeforeOperationHook,
  type PayloadRequest,
} from "payload";
import { mainRow } from "@/content/state";
import { object } from "@/content/values";
import { snapshotOf, writeState } from "@/content/writeState";
import { afterTransaction } from "@/lib/transactionIntegrity";

type Stage = {
  directory: string;
  storage: string;
  published: Set<string>;
  retired: Set<string>;
  sources: Map<string, Map<string, string>>;
};

const stages = new WeakMap<object, Stage>();
const writeError = () =>
  new APIError("The media files could not be saved.", 409);

function stageOf(req: PayloadRequest) {
  const key = req.context.localMediaStage;
  return typeof key === "object" && key !== null ? stages.get(key) : undefined;
}

export function mediaFilename(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return;
  if (
    path.basename(value) !== value ||
    value.includes("\\") ||
    value === "." ||
    value === ".."
  ) {
    throw writeError();
  }
  return value;
}

function mediaNames(record: Record<string, unknown>): string[] {
  return [
    record.filename,
    ...Object.values(object(record.sizes)).map((size) => object(size).filename),
  ]
    .map(mediaFilename)
    .filter((name): name is string => name !== undefined);
}

function absent(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function exists(filename: string) {
  try {
    await stat(filename);
    return true;
  } catch (error) {
    if (!absent(error)) throw error;
    return false;
  }
}

const disposableName = (name: string) => {
  const { name: stem, ext } = path.parse(name);
  return `${stem.slice(0, 64)}-${randomUUID()}${ext}`;
};

/**
 * Payload processes the upload normally in an operation-local directory. Its
 * early deletion can only touch copies there, never the served files.
 */
export const isolateMediaFiles: CollectionBeforeOperationHook = async ({
  args,
  collection,
  operation,
  req,
}) => {
  if (!["create", "update", "delete"].includes(operation) || !collection.upload)
    return args;
  const { staticDir, disableLocalStorage } = collection.upload;
  const options = args as { id?: number; duplicateFromID?: number };
  const original = "collection" in args ? args.collection : undefined;
  if (!original) return args;

  if (disableLocalStorage) {
    // Payload's early local delete also runs for cloud-backed collections.
    return {
      ...args,
      collection: {
        ...original,
        config: {
          ...original.config,
          upload: { ...collection.upload, staticDir: undefined },
        },
      },
      overwriteExistingFiles: false,
    };
  }
  if (!staticDir) throw writeError();
  if (operation === "update" && !req.file && !req.query.uploadEdits)
    return args;

  const directory = await mkdtemp(path.join(tmpdir(), "cms-media-"));
  const stage: Stage = {
    directory,
    storage: path.resolve(staticDir),
    published: new Set(),
    retired: new Set(),
    sources: new Map(),
  };
  try {
    await afterTransaction(req, async (outcome) => {
      try {
        const remove =
          outcome === "committed"
            ? stage.retired
            : outcome === "rolledBack"
              ? stage.published
              : [];
        await Promise.all(
          [...remove].map((name) =>
            rm(path.join(stage.storage, name), { force: true }),
          ),
        );
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }

  const key = {};
  req.context.localMediaStage = key;
  stages.set(key, stage);
  if (!req.file && operation !== "delete") {
    // Crop, refocus and duplicate can read the existing original for processing.
    const state = writeState(req);
    const originals =
      options.duplicateFromID != null
        ? [await mainRow(req, "media", options.duplicateFromID)]
        : [...(state?.snapshots.values() ?? [])].map(({ live }) => live);
    for (const record of originals) {
      const name = mediaFilename(record.filename);
      if (name && (await exists(path.join(stage.storage, name)))) {
        await copyFile(
          path.join(stage.storage, name),
          path.join(directory, name),
        );
      }
    }
  }
  return {
    ...args,
    collection: {
      ...original,
      config: {
        ...original.config,
        upload: { ...collection.upload, staticDir: directory },
      },
    },
    overwriteExistingFiles: false,
  };
};

/** A crop can retain a name in staging. Give it a new name before storage. */
export const planLocalMediaWrite: CollectionBeforeChangeHook = async ({
  data,
  req,
}) => {
  const stage = stageOf(req);
  const main = mediaFilename(data.filename);
  if (!stage || !req.file || !main) return data;
  const destinations = new Map<string, string>();
  for (const name of mediaNames(data)) {
    const target = (await exists(path.join(stage.storage, name)))
      ? disposableName(name)
      : name;
    destinations.set(name, target);
  }
  const filename = destinations.get(main)!;
  stage.sources.set(filename, destinations);
  const sizes = Object.fromEntries(
    Object.entries(object(data.sizes)).map(([key, raw]) => {
      const size = object(raw);
      const name = mediaFilename(size.filename);
      return [key, name ? { ...size, filename: destinations.get(name) } : size];
    }),
  );
  return { ...data, filename, sizes };
};

/** Publish the new bytes only after all document guards have accepted the row. */
export const publishLocalMedia: CollectionAfterChangeHook = async ({
  doc,
  operation,
  req,
}) => {
  const stage = stageOf(req);
  if (!stage || !req.file) return doc;
  const stored = await mainRow(req, "media", doc.id);
  const name = mediaFilename(stored.filename);
  const originals = name ? stage.sources.get(name) : undefined;
  if (!originals) throw writeError();

  await mkdir(stage.storage, { recursive: true });
  for (const [source, target] of originals) {
    if (stage.published.has(target)) continue;
    await copyFile(
      path.join(stage.directory, source),
      path.join(stage.storage, target),
      constants.COPYFILE_EXCL,
    );
    stage.published.add(target);
  }
  if (operation === "update") {
    for (const name of mediaNames(snapshotOf(req, doc.id).live))
      stage.retired.add(name);
  }
  return doc;
};

export const retireLocalMedia: CollectionAfterDeleteHook = ({
  id,
  doc,
  req,
}) => {
  const stage = stageOf(req);
  if (stage) {
    for (const name of mediaNames(snapshotOf(req, id).live))
      stage.retired.add(name);
  }
  return doc;
};
