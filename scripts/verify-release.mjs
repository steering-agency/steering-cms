// The HTTP side of scripts/verify-release.sh. It runs in a container on the
// same private network as the CMS, and keeps what it made in a state file.
//
//   node verify-release.mjs <step> [base]
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const [step, base = "http://cms:3000"] = process.argv.slice(2);
const STATE = "/state/state.json";

const state = () => {
  try {
    return JSON.parse(readFileSync(STATE, "utf8"));
  } catch {
    return {};
  }
};
const save = (more) =>
  writeFileSync(STATE, JSON.stringify({ ...state(), ...more }));

const fail = (message) => {
  console.error(`FAILED (${step}): ${message}`);
  process.exit(1);
};
const expect = (condition, message) => condition || fail(message);

async function request(method, path, { auth, body, form } = {}) {
  const headers = {};
  if (auth) headers.Authorization = auth;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  return response;
}

async function json(method, path, options) {
  const response = await request(method, path, options);
  const text = await response.text();
  if (!response.ok) fail(`${method} ${path} gave ${response.status}: ${text}`);
  return JSON.parse(text);
}

async function waitFor(path) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      if ((await request("GET", path)).status === 200) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  fail(`${path} never answered 200`);
}

const login = async () => {
  const { email, password } = state();
  const { token } = await json("POST", "/api/users/login", {
    body: { email, password },
  });
  return `JWT ${token}`;
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function download(auth, url) {
  const { pathname, search } = new URL(url, base);
  const response = await request("GET", `${pathname}${search}`, { auth });
  expect(response.status === 200, `${pathname} gave ${response.status}`);
  return sha256(Buffer.from(await response.arrayBuffer()));
}

// A 4x4 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fLo9EAAAAAElFTkSuQmCC",
  "base64",
);

const steps = {
  async healthy() {
    await waitFor("/api/healthz");
  },

  async ready() {
    await waitFor("/api/healthz");
    await waitFor("/api/readyz");
  },

  /** Chooses the owner the later steps log in as. */
  async owner() {
    const email = "owner@example.com";
    const password = randomBytes(18).toString("base64url");
    save({ email, password });
    process.stdout.write(password);
  },

  /** Releases before the bootstrap script made the first user over the web. */
  async register() {
    const { email, password } = state();
    await json("POST", "/api/users/first-register", {
      body: { email, password, role: "super-admin" },
    });
  },

  async "registration-refused"() {
    const body = {
      email: "intruder@example.com",
      password: "intruder-password-1",
      role: "super-admin",
    };
    for (const path of ["/api/users/first-register", "/api/users"]) {
      const response = await request("POST", path, { body });
      expect(!response.ok, `${path} accepted a first user`);
    }
  },

  async create() {
    const auth = await login();
    const { doc: site } = await json("POST", "/api/sites", {
      auth,
      body: { name: "Verify", slug: "verify" },
    });
    const { doc: token } = await json("POST", "/api/api-tokens", {
      auth,
      body: { name: "verify", site: site.id },
    });
    const { doc: page } = await json("POST", "/api/pages?locale=fa", {
      auth,
      body: {
        site: site.id,
        title: "درباره",
        slug: "about",
        _status: "published",
      },
    });
    await json("PATCH", `/api/pages/${page.id}?locale=en`, {
      auth,
      body: { title: "About", slug: "about", _status: "published" },
    });
    const form = new FormData();
    form.set("_payload", JSON.stringify({ site: site.id, alt: "dot" }));
    form.set("file", new File([PNG], "dot.png", { type: "image/png" }));
    const { doc: media } = await json("POST", "/api/media?locale=fa", {
      auth,
      form,
    });
    save({
      site: site.id,
      token: token.apiKey,
      url: media.url,
      digest: await download(auth, media.url),
    });
  },

  /** Everything made before is still there and still works. */
  async check() {
    const auth = await login();
    const { token, url, digest, slugs = [] } = state();
    const asToken = `api-tokens API-Key ${token}`;
    for (const slug of ["about", ...slugs]) {
      const { docs } = await json(
        "GET",
        `/api/pages?where[slug][equals]=${slug}&locale=fa`,
        { auth: asToken },
      );
      expect(docs.length === 1, `the token does not find the page ${slug}`);
    }
    expect((await download(auth, url)) === digest, "the media file changed");
  },

  /** Create, rename, publish and unpublish, as an editor would. */
  async edit() {
    const auth = await login();
    const { site, slugs = [] } = state();
    const slug = `edited-${slugs.length}`;
    const { doc } = await json("POST", "/api/pages?locale=fa&draft=true", {
      auth,
      body: {
        site,
        title: "نو",
        slug: `draft-${slugs.length}`,
        _status: "draft",
      },
    });
    const path = `/api/pages/${doc.id}?locale=fa`;
    await json("PATCH", path, { auth, body: { slug, _status: "published" } });
    await json("PATCH", path, { auth, body: { _status: "draft" } });
    await json("PATCH", path, { auth, body: { _status: "published" } });
    save({ slugs: [...slugs, slug] });
  },
};

await (steps[step] ?? (() => fail("unknown step")))();
console.log(step === "owner" ? "" : `ok ${step}`);
