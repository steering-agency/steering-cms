/** Sites, people and reading what is stored, shared by the editorial tests. */
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { randomUUID } from "node:crypto";
import { login, rest } from "./helpers";

export const password = "int-test-password-1";

/** A 1x1 PNG. */
export const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export type Versioned = "pages" | "posts" | "projects";

export const VERSIONED: readonly Versioned[] = ["pages", "posts", "projects"];

/** `summary` is required by projects and ignored by the others. */
export const contentData = (title: string, site: number, extra = {}) => ({
  title,
  summary: "s",
  site,
  ...extra,
});

export async function publishedFields(
  payload: Payload,
  collection: Versioned,
  site: number,
) {
  if (collection === "pages") return {};
  const kind = collection === "posts" ? "post" : "project";
  const slug = `category-${randomUUID()}`;
  const category = await payload.create({
    collection: "categories",
    locale: "en",
    data: { name: slug, slug, site, kind },
  });
  if (collection === "posts") return { category: category.id };
  const cover = await payload.create({
    collection: "media",
    locale: "en",
    data: { alt: "Cover image", site },
    file: {
      data: png,
      name: `${slug}.png`,
      mimetype: "image/png",
      size: png.length,
    },
  });
  return {
    category: category.id,
    client: "Example studio",
    cover: cover.id,
    displayDate: "2025-01-01T00:00:00.000Z",
  };
}

export async function createSite(
  payload: Payload,
  name: string,
  defaultLocale: "en" | "fa" = "fa",
) {
  const unique = `${name}-${Date.now()}`;
  const site = await payload.create({
    collection: "sites",
    data: {
      name: unique,
      slug: unique,
      locales: ["fa", "en"],
      defaultLocale,
    },
  });
  return site.id;
}

export async function createUser(
  payload: Payload,
  name: string,
  role: "super-admin" | "site-admin" | "site-editor",
  sites: number[] = [],
) {
  const email = `${name}-${Date.now()}@example.com`;
  const user = await payload.create({
    collection: "users",
    data: {
      email,
      password,
      role,
      sites: sites.map((site) => ({ site })),
    },
  });
  return { id: user.id, token: await login(payload, email, password) };
}

export async function createApiKey(payload: Payload, site: number) {
  const token = await payload.create({
    collection: "api-tokens",
    data: { name: "editorial", site, enableAPIKey: true },
  });
  return String(token.apiKey);
}

export async function query(
  payload: Payload,
  statement: ReturnType<typeof sql>,
) {
  const db = payload.db as unknown as {
    drizzle: {
      execute: (s: unknown) => Promise<{ rows: Record<string, unknown>[] }>;
    };
  };
  return (await db.drizzle.execute(statement)).rows;
}

/** A document's live rows, exactly as stored. */
export async function liveRows(
  payload: Payload,
  collection: Versioned,
  id: number,
) {
  const main = await query(
    payload,
    sql`SELECT * FROM ${sql.identifier(collection)} WHERE id = ${id}`,
  );
  const localized = await query(
    payload,
    sql`SELECT * FROM ${sql.identifier(`${collection}_localized`)}
         WHERE _parent_id = ${id} ORDER BY _locale`,
  );
  return JSON.stringify({ main, localized });
}

export async function count(payload: Payload, table: string) {
  const rows = await query(
    payload,
    sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}`,
  );
  return Number(rows[0]!.n);
}

export async function versionsOf(
  payload: Payload,
  collection: Versioned,
  id: number,
) {
  const found = await payload.findVersions({
    collection,
    where: { parent: { equals: id } },
    // Not by date: a restored version takes the document's creation date.
    sort: "id",
    locale: "all",
    pagination: false,
    depth: 0,
  });
  return found.docs as unknown as {
    id: number;
    version: {
      title?: Record<string, string>;
      slug?: Record<string, string>;
      _status?: string;
      site?: number;
    };
  }[];
}

export type Answer = {
  status: number;
  message: string;
  errors: { path?: string; message: string }[];
  doc?: Record<string, unknown> & { id: number };
  body: Record<string, unknown>;
};

/** A REST call with a JSON body, and its answer in one shape. */
export async function send(
  method: string,
  path: string,
  auth: { token?: string; apiKey?: string },
  body?: object,
  headers: Record<string, string> = {},
): Promise<Answer> {
  const response = await rest(path, {
    ...auth,
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const json = (text.startsWith("{") ? JSON.parse(text) : {}) as {
    doc?: Answer["doc"];
    message?: string;
    errors?: {
      message: string;
      data?: { errors?: { path: string; message: string }[] };
    }[];
  };
  return {
    status: response.status,
    message: json.message ?? json.errors?.[0]?.message ?? "",
    errors: (json.errors ?? []).flatMap(
      (error) => error.data?.errors ?? [{ message: error.message }],
    ),
    doc: json.doc,
    body: json as Record<string, unknown>,
  };
}
