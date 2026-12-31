/**
 * Synthetic content, created through the REST API as an editor would: two
 * sites, every role, API tokens, every media type (with one file replaced and
 * one item deleted), documents in both languages with drafts and versions,
 * redirects, menus and settings. Used by the backup tests and recovery drills.
 */
import { randomBytes } from "node:crypto";
import sharp from "sharp";

export type Account = {
  email: string;
  password: string;
  role: "super-admin" | "site-admin" | "site-editor";
};

export type Seeded = {
  sites: { id: number; previewSecret: string }[];
  /** The owner passed in, then one of each other role and one disabled. */
  accounts: Account[];
  disabledEmail: string;
  tokens: { site: number; key: string }[];
  media: { id: number; filename: string; url: string }[];
  /** Addresses of media that was replaced or deleted again. */
  removedUrls: string[];
  /** A published page and one with an unpublished change. */
  pageId: number;
  draftPageId: number;
};

export type Api = <T = Record<string, unknown>>(
  method: string,
  path: string,
  body?: unknown,
) => Promise<T>;

export async function request(
  base: string,
  authorization: string | undefined,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const headers = new Headers();
  if (authorization) headers.set("Authorization", authorization);
  const form = body instanceof FormData;
  if (body !== undefined && !form) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  });
}

export async function login(
  base: string,
  account: { email: string; password: string },
): Promise<string> {
  const response = await request(base, undefined, "POST", "/api/users/login", {
    email: account.email,
    password: account.password,
  });
  const result = (await response.json()) as { token?: string };
  if (!result.token) {
    throw new Error(`login of ${account.email} gave ${response.status}`);
  }
  return result.token;
}

export async function apiAs(base: string, account: Account): Promise<Api> {
  const authorization = `JWT ${await login(base, account)}`;
  return async <T>(method: string, path: string, body?: unknown) => {
    const response = await request(base, authorization, method, path, body);
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} gave ${response.status}: ${text}`);
    }
    return JSON.parse(text) as T;
  };
}

type Doc<T> = { doc: T };

const richText = (value: string) => ({
  root: {
    type: "root",
    format: "",
    indent: 0,
    version: 1,
    direction: null,
    children: [
      {
        type: "paragraph",
        version: 1,
        format: "",
        indent: 0,
        direction: null,
        textFormat: 0,
        children: [
          {
            type: "text",
            version: 1,
            text: value,
            format: 0,
            mode: "normal",
            style: "",
            detail: 0,
          },
        ],
      },
    ],
  },
});

/** Noise, so that files do not compress to nothing and each one differs. */
export async function image(
  format: "jpeg" | "png" | "webp" | "avif",
  width = 1400,
  height = 900,
): Promise<Buffer> {
  return sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .toFormat(format, format === "avif" ? { effort: 0 } : {})
    .toBuffer();
}

export function pdf(): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
    `<< /Length 32 >>\nstream\n${randomBytes(16).toString("hex")}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const start = body.length;
  const entries = offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

export function mp4(bytes = 64 * 1024): Buffer {
  const header = Buffer.concat([
    Buffer.from([0, 0, 0, 32]),
    Buffer.from("ftypisom", "latin1"),
    Buffer.from([0, 0, 2, 0]),
    Buffer.from("isomiso2avc1mp41", "latin1"),
  ]);
  const data = randomBytes(bytes);
  const box = Buffer.alloc(8);
  box.writeUInt32BE(data.length + 8, 0);
  box.write("mdat", 4, "latin1");
  return Buffer.concat([header, box, data]);
}

export function upload(
  file: Buffer,
  name: string,
  type: string,
  fields: Record<string, unknown>,
): FormData {
  const form = new FormData();
  form.set("_payload", JSON.stringify(fields));
  form.set("file", new File([new Uint8Array(file)], name, { type }));
  return form;
}

export async function seed(
  base: string,
  owner: Account,
  volume: { documents?: number; files?: number } = {},
): Promise<Seeded> {
  const api = await apiAs(base, owner);
  const sites: Seeded["sites"] = [];
  for (const slug of ["alpha", "beta"]) {
    const { doc } = await api<Doc<{ id: number; previewSecret: string }>>(
      "POST",
      "/api/sites",
      {
        name: slug,
        slug,
        locales: ["fa", "en"],
        defaultLocale: "en",
        previewUrl: `https://${slug}.example.com`,
      },
    );
    sites.push({ id: doc.id, previewSecret: doc.previewSecret });
  }
  const [alpha, beta] = sites as [Seeded["sites"][0], Seeded["sites"][0]];

  const password = () => randomBytes(18).toString("base64url");
  const accounts: Account[] = [
    owner,
    {
      email: "admin@example.com",
      password: password(),
      role: "site-admin",
    },
    {
      email: "editor@example.com",
      password: password(),
      role: "site-editor",
    },
  ];
  for (const [index, account] of accounts.slice(1).entries()) {
    await api("POST", "/api/users", {
      ...account,
      sites: [{ site: sites[index]!.id }],
    });
  }
  const disabledEmail = "disabled@example.com";
  await api("POST", "/api/users", {
    email: disabledEmail,
    password: password(),
    role: "site-editor",
    sites: [{ site: alpha.id }],
    active: false,
  });

  const tokens: Seeded["tokens"] = [];
  for (const site of sites) {
    const { doc } = await api<Doc<{ apiKey: string }>>(
      "POST",
      "/api/api-tokens",
      { name: `frontend ${site.id}`, site: site.id },
    );
    tokens.push({ site: site.id, key: doc.apiKey });
  }

  type Media = { id: number; filename: string; url: string };
  const addMedia = async (
    file: Buffer,
    name: string,
    type: string,
    site = alpha.id,
  ) => {
    const { doc } = await api<Doc<Media>>(
      "POST",
      "/api/media?locale=en",
      upload(file, name, type, { site, alt: `Description for ${name}` }),
    );
    return doc;
  };
  const media: Media[] = [];
  media.push(await addMedia(await image("jpeg"), "photo.jpg", "image/jpeg"));
  media.push(await addMedia(await image("png"), "drawing.png", "image/png"));
  media.push(await addMedia(await image("webp"), "cover.webp", "image/webp"));
  media.push(
    await addMedia(
      await image("avif", 640, 400),
      "small.avif",
      "image/avif",
      beta.id,
    ),
  );
  media.push(await addMedia(pdf(), "brochure.pdf", "application/pdf"));
  media.push(await addMedia(mp4(), "clip.mp4", "video/mp4", beta.id));
  for (let index = media.length; index < (volume.files ?? 0); index += 1) {
    media.push(
      await addMedia(
        await image("jpeg", 1300, 700),
        `extra-${index}.jpg`,
        "image/jpeg",
        sites[index % sites.length]!.id,
      ),
    );
  }

  // One file replaced by another and one item deleted: neither may come back.
  const removedUrls: string[] = [];
  const replaced = await addMedia(
    await image("jpeg"),
    "first-version.jpg",
    "image/jpeg",
  );
  removedUrls.push(replaced.url);
  const { doc: replacement } = await api<Doc<Media>>(
    "PATCH",
    `/api/media/${replaced.id}?locale=en`,
    upload(await image("jpeg"), "second-version.jpg", "image/jpeg", {}),
  );
  media.push(replacement);
  const deleted = await addMedia(
    await image("png"),
    "deleted.png",
    "image/png",
  );
  removedUrls.push(deleted.url);
  await api("DELETE", `/api/media/${deleted.id}`);

  const create = async (collection: string, data: Record<string, unknown>) =>
    (
      await api<Doc<{ id: number }>>(
        "POST",
        `/api/${collection}?locale=en${data._status === "draft" ? "&draft=true" : ""}`,
        data,
      )
    ).doc.id;
  const translateDraft = (
    collection: string,
    id: number,
    data: Record<string, unknown>,
  ) =>
    api("PATCH", `/api/${collection}/${id}?locale=fa&draft=true`, {
      ...data,
      _status: "draft",
    });
  const publishTranslation = async (
    collection: string,
    id: number,
    data: Record<string, unknown>,
  ) => {
    await translateDraft(collection, id, data);
    const path = `/api/${collection}/${id}`;
    const state = await api<{ fingerprint: string }>(
      "GET",
      `${path}/language-state?locale=fa`,
    );
    await api("POST", `${path}/approve-language`, {
      locale: "fa",
      fingerprint: state.fingerprint,
    });
    await api("PATCH", `${path}?locale=en`, {
      _status: "published",
      languages: ["en", "fa"],
    });
  };
  for (const item of [media[0]!, media[3]!]) {
    await api("PATCH", `/api/media/${item.id}?locale=fa`, {
      alt: `تصویر ${item.filename}`,
      languages: ["en", "fa"],
      confirmLanguages: ["fa"],
    });
  }
  const postCategory = await create("categories", {
    site: beta.id,
    name: "News",
    slug: "news",
    kind: "post",
  });
  const projectCategory = await create("categories", {
    site: alpha.id,
    name: "Projects",
    slug: "projects",
    kind: "project",
  });

  const pageId = await create("pages", {
    site: alpha.id,
    title: "About",
    slug: "about",
    content: richText("Hello world"),
    _status: "published",
  });
  await publishTranslation("pages", pageId, {
    title: "دربارهٔ ما",
    content: richText("سلام دنیا"),
  });
  // Published, then changed without publishing.
  const draftPageId = await create("pages", {
    site: alpha.id,
    title: "Team",
    slug: "team",
    _status: "published",
  });
  await api("PATCH", `/api/pages/${draftPageId}?locale=fa&draft=true`, {
    title: "تیم ما",
    _status: "draft",
  });
  const postId = await create("posts", {
    site: beta.id,
    title: "News",
    slug: "news",
    excerpt: "Summary",
    category: postCategory,
    featuredImage: media[3]!.id,
    content: richText("News content"),
    _status: "published",
  });
  await publishTranslation("posts", postId, {
    title: "خبر",
    excerpt: "خلاصه",
    content: richText("متن خبر"),
  });
  const projectId = await create("projects", {
    site: alpha.id,
    title: "Tower",
    slug: "tower",
    summary: "Summary",
    client: "A studio",
    category: projectCategory,
    cover: media[0]!.id,
    displayDate: "2025-01-01T00:00:00Z",
    year: 2025,
    gallery: [media[0]!.id, media[1]!.id],
    _status: "published",
  });
  await publishTranslation("projects", projectId, {
    title: "پروژه",
    summary: "خلاصه",
    client: "استودیو",
  });
  await create("pages", {
    site: beta.id,
    title: "تماس",
    slug: "contact",
    _status: "published",
  });
  await create("pages", {
    site: beta.id,
    title: "پیش‌نویس",
    slug: "unpublished",
    _status: "draft",
  });

  for (const site of sites) {
    await create("redirects", {
      site: site.id,
      from: "/old",
      to: "/about",
      type: "301",
    });
    await create("site-settings", {
      site: site.id,
      siteTitle: "وب‌سایت",
      defaultOgImage: site.id === alpha.id ? media[0]!.id : media[3]!.id,
      contactEmail: "info@example.com",
      social: [{ platform: "website", url: "https://example.com" }],
      _status: "published",
    });
    await create("navigation", {
      site: site.id,
      items: [{ label: "خانه", type: "external", url: "https://example.com/" }],
      _status: "published",
    });
    await create("footer", {
      site: site.id,
      copyright: "۱۴۰۵",
      columns: [{ title: "پیوندها", links: [] }],
      _status: "published",
    });
  }

  for (let index = 0; index < (volume.documents ?? 0); index += 1) {
    const collection = (["pages", "posts"] as const)[index % 2]!;
    const id = await create(collection, {
      site: sites[index % sites.length]!.id,
      title: `Document ${index}`,
      slug: `document-${index}`,
      content: richText(`Text ${index} `.repeat(20)),
      ...(collection === "posts" ? { category: postCategory } : {}),
      _status: index % 5 === 0 ? "draft" : "published",
    });
    if (index % 3 === 0) {
      const save = index % 5 === 0 ? translateDraft : publishTranslation;
      await save(collection, id, {
        title: `سند ${index}`,
        content: richText(`متن ${index} `.repeat(20)),
      });
    }
  }

  return {
    sites,
    accounts,
    disabledEmail,
    tokens,
    media,
    removedUrls,
    pageId,
    draftPageId,
  };
}
