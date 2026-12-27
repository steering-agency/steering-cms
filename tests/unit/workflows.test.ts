/**
 * Nothing in this repository may publish. These are text checks on the
 * workflows and on the script they run, with examples of what must be caught.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

const WORKFLOWS = readdirSync(path.join(ROOT, ".github/workflows")).map(
  (name) => `.github/workflows/${name}`,
);

/** Comments may say what is not done. */
const code = (text: string) =>
  text
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");

const PUBLISHING: Record<string, RegExp> = {
  "a write permission": /:\s*write\b|write-all/,
  "a registry login": /login-action|docker\s+login|podman\s+login/,
  "an image push":
    /docker\s+push|--push\b|\bpush:\s*true|--output[= ]type=registry/,
  "a package publish": /(npm|pnpm|yarn)\s+publish/,
  "a tag or release":
    /gh\s+release|git\s+tag|git\s+push|action-gh-release|create-release/,
  "a stored secret": /\$\{\{\s*secrets\./,
  "an identity token": /id-token/,
  "a deployment environment": /^\s+environment:/m,
};

const publishes = (text: string) =>
  Object.entries(PUBLISHING)
    .filter(([, pattern]) => pattern.test(code(text)))
    .map(([what]) => what);

/** The top-level `permissions` block, as its indented lines. */
function permissions(text: string): string[] {
  const block = /^permissions:\n((?:[ \t]+.*\n)+)/m.exec(text);
  return block
    ? block[1]!
        .trim()
        .split("\n")
        .map((l) => l.trim())
    : [];
}

/** The events a workflow starts on. */
function triggers(text: string): string[] {
  const block = /^on:\n((?:(?:[ \t]+.*)?\n)+?)(?=^\S)/m.exec(text);
  return [...(block?.[1] ?? "").matchAll(/^ {2}([a-z_]+):/gm)].map(
    (match) => match[1]!,
  );
}

describe("workflows", () => {
  it.each(WORKFLOWS)("%s can only read and publishes nothing", (file) => {
    const text = read(file);
    expect(permissions(text)).toEqual(["contents: read"]);
    // No job may widen them.
    expect(code(text).match(/^\s*permissions:/gm)).toHaveLength(1);
    expect(publishes(text)).toEqual([]);
  });

  it.each(WORKFLOWS)("%s pins every action to a commit", (file) => {
    const used = [...code(read(file)).matchAll(/uses:\s*(\S+)/g)];
    for (const [, action] of used) {
      expect(action).toMatch(/@[0-9a-f]{40}$/);
    }
  });

  it("verifies releases only when started by hand", () => {
    expect(triggers(read(".github/workflows/release.yml"))).toEqual([
      "workflow_dispatch",
    ]);
  });

  it("runs a verification script that publishes nothing", () => {
    expect(publishes(read("scripts/verify-release.sh"))).toEqual([]);
  });

  it("keeps the package private", () => {
    expect(JSON.parse(read("package.json"))).toMatchObject({ private: true });
  });

  it.each([
    ["permissions:\n  packages: write\n", "a write permission"],
    ["permissions: write-all\n", "a write permission"],
    ["      - uses: docker/login-action@abc\n", "a registry login"],
    ["        run: docker login ghcr.io\n", "a registry login"],
    ["        run: docker push ghcr.io/a/b\n", "an image push"],
    ["        run: docker buildx build --push .\n", "an image push"],
    ["          push: true\n", "an image push"],
    ["        run: pnpm publish\n", "a package publish"],
    ["        run: gh release create v1\n", "a tag or release"],
    ["        run: git tag v1\n", "a tag or release"],
    ["          TOKEN: ${{ secrets.TOKEN }}\n", "a stored secret"],
    ["      id-token: none\n", "an identity token"],
    ["    environment: production\n", "a deployment environment"],
  ])("would catch %j", (text, what) => {
    expect(publishes(text)).toContain(what);
  });

  it("reads triggers and permissions as written", () => {
    const text =
      "on:\n  push:\n    branches: [main]\n  release:\n\njobs:\n  a:\n";
    expect(triggers(text)).toEqual(["push", "release"]);
    expect(permissions("jobs:\n")).toEqual([]);
  });
});

describe("pinned images", () => {
  const digests = (file: string, image: string) =>
    [...read(file).matchAll(new RegExp(`${image}@(sha256:[0-9a-f]{64})`, "g"))]
      .map((match) => match[1])
      .filter((value, index, all) => all.indexOf(value) === index);

  it("uses one Postgres everywhere", () => {
    const files = [
      ".github/workflows/ci.yml",
      "docker-compose.yml",
      "scripts/verify-release.sh",
    ];
    const found = files.flatMap((file) => digests(file, "postgres:16"));
    expect(found).toHaveLength(files.length);
    expect(new Set(found).size).toBe(1);
  });

  it("pins the Dockerfile frontend", () => {
    expect(read("Dockerfile").split("\n")[0]).toMatch(
      /^# syntax=docker\/dockerfile:1@sha256:[0-9a-f]{64}$/,
    );
  });

  it("runs the verification helper on the image the release is built on", () => {
    const base = digests("Dockerfile", "node:24-alpine");
    expect(base).toHaveLength(1);
    expect(digests("scripts/verify-release.sh", "node:24-alpine")).toEqual(
      base,
    );
  });
});

describe("the quick start", () => {
  it("has a value in .env.example for every variable Compose requires", () => {
    const required = [
      ...code(read("docker-compose.yml")).matchAll(/\$\{([A-Z0-9_]+):?\?/g),
    ].map((match) => match[1]!);
    expect(required).toContain("PAYLOAD_SECRET");
    const example = read(".env.example");
    const unset = [...new Set(required)].filter(
      (name) => !new RegExp(`^${name}=.+$`, "m").test(example),
    );
    expect(unset).toEqual([]);
  });
});

describe("storage keys in Compose", () => {
  // The CMS service reads the whole .env, which also holds the other keys.
  const cms = read("docker-compose.yml")
    .split(/^ {2}cms:$/m)[1]!
    .split(/^networks:$/m)[0]!;

  it.each(["BACKUP", "RESTORE"])("gives the CMS no %s key", (role) => {
    for (const name of ["ACCESS_KEY_ID", "SECRET_ACCESS_KEY"]) {
      expect(cms).toMatch(new RegExp(`^ {6}MEDIA_${role}_${name}: ""$`, "m"));
    }
  });
});
