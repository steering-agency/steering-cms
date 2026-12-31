import {
  APIError,
  type CollectionBeforeOperationHook,
  type CollectionSlug,
  type PayloadRequest,
  type Where,
} from "payload";
import { isSuperAdmin, type AccessUser } from "@/access/roles";
import { userSiteIds } from "@/access/siteScope";
import { sameTransaction } from "@/access/lockedDocuments";
import { extractID } from "@/lib/extractID";
import { siteID } from "@/hooks/uniqueSlugs";
import { latestRow, mainRow } from "./state";
import { lockPublicationDocument, lockPublicationSite } from "./transaction";
import { object, type ContentData } from "./values";

type Snapshot = { live: ContentData; latest: ContentData };

type WriteState = {
  args: {
    id?: number | string;
    data?: ContentData;
    draft?: boolean;
    trash?: boolean;
    where?: Where;
    limit?: number;
    sort?: string | string[];
    overrideAccess?: boolean;
    duplicateFromID?: number | string;
  };
  operation: string;
  restoring: boolean;
  bulk: boolean;
  snapshots: ReadonlyMap<string, Snapshot>;
};

const states = new WeakMap<object, WriteState>();

export function writeState(req: PayloadRequest): WriteState | undefined {
  const key = req.context.contentWrite;
  return (
    states.get(req) ??
    (typeof key === "object" && key !== null ? states.get(key) : undefined)
  );
}

async function parentOf(
  req: PayloadRequest,
  collection: CollectionSlug,
  version: number | string,
) {
  const { docs } = await req.payload.db.findVersions({
    collection,
    where: { id: { equals: version } },
    limit: 1,
    pagination: false,
    select: { parent: true },
    req,
  });
  return extractID(docs[0]?.parent);
}

async function siteCandidates(
  req: PayloadRequest,
  state: WriteState,
): Promise<number[]> {
  const user = req.user as AccessUser;
  if (!state.args.overrideAccess && !isSuperAdmin(user)) {
    return userSiteIds(user)
      .map(siteID)
      .filter((id): id is number => id !== null);
  }
  const { docs } = await req.payload.db.find({
    collection: "sites",
    pagination: false,
    req,
    select: { id: true },
  });
  return docs.map((site) => Number(site.id));
}

/** Lock before Payload reads any version it will merge into a write. */
export const prepareWrite: CollectionBeforeOperationHook = async ({
  args,
  collection,
  operation,
  req,
}) => {
  if (!["create", "update", "delete", "restoreVersion"].includes(operation))
    return args;

  const input = args as WriteState["args"];
  const restoring = operation === "restoreVersion";
  const bulk = !input.id && (operation === "update" || operation === "delete");
  const snapshots = new Map<string, Snapshot>();
  const state: WriteState = {
    args: input,
    operation,
    restoring,
    bulk,
    snapshots,
  };
  const key = {};
  req.context.contentWrite = key;
  states.set(key, state);
  states.set(req, state);
  const slug = collection.slug;
  let id = input.id;
  if (restoring && id) id = (await parentOf(req, slug, id)) ?? undefined;

  let site = operation === "create" ? siteID(input.data?.site) : null;
  if (id !== undefined && /^\d+$/.test(String(id))) {
    const identity = await req.payload.db.findOne({
      collection: slug,
      where: { id: { equals: id } },
      req,
      select: { site: true },
    });
    site = siteID(object(identity).site);
  }

  const sites =
    site !== null
      ? [site]
      : bulk || operation === "create"
        ? await siteCandidates(req, state)
        : [];
  for (const site of [...new Set(sites)].sort((a, b) => a - b)) {
    await lockPublicationSite(req, site);
  }

  let ids: (number | string)[] = id === undefined ? [] : [id];
  if (bulk && input.where) {
    const variants =
      input.draft || input.data?.deletedAt ? [true, false] : [false];
    for (const draft of variants) {
      const found = await req.payload.find({
        collection: slug,
        where: input.where,
        draft,
        trash: input.trash,
        depth: 0,
        pagination: false,
        select: {},
        sort: input.sort,
        limit: input.limit,
        locale: req.locale,
        fallbackLocale: false,
        overrideAccess: input.overrideAccess,
        user: req.user ?? undefined,
        req: sameTransaction(req),
      });
      ids.push(...found.docs.map((doc) => doc.id));
    }
  }
  ids = [...new Set(ids)]
    .filter((id) => /^\d+$/.test(String(id)))
    .sort((a, b) => Number(a) - Number(b));
  for (const id of ids) await lockPublicationDocument(req, slug, id);
  for (const id of ids) {
    const live = await mainRow(req, slug, id);
    const latest = await latestRow(req, slug, id);
    snapshots.set(String(id), { live, latest });
  }

  // The upload validator can read this field, but it never belongs to the stored document.
  if (input.data && "confirmLanguages" in input.data) {
    const { confirmLanguages: _confirm, ...data } = object(input.data);
    return { ...args, data };
  }
  if (
    operation === "update" &&
    collection.trash &&
    input.data?.deletedAt === null &&
    [...snapshots.values()].some(({ live }) => live.deletedAt)
  ) {
    if ([...snapshots.values()].some(({ live }) => !live.deletedAt)) {
      throw new APIError(
        "Select only trashed records when restoring from trash.",
        400,
      );
    }
    return {
      ...args,
      draft: false,
      publishAllLocales: false,
      data: { ...input.data, _status: "draft" },
    };
  }
  if (
    operation === "create" &&
    input.duplicateFromID &&
    collection.versions?.drafts
  ) {
    return { ...args, draft: true, data: { ...input.data, _status: "draft" } };
  }
  return args;
};

export function snapshotOf(req: PayloadRequest, id: unknown): Snapshot {
  const state = writeState(req);
  const snapshot = state?.snapshots.get(String(id));
  if (!snapshot && id != null && state?.operation !== "create") {
    throw new APIError(
      "The record changed while this operation was being prepared. Try again.",
      409,
    );
  }
  return snapshot ?? { live: {}, latest: {} };
}
