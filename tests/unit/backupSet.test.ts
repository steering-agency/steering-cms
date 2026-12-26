import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkIdentity, copySealed } from "@/ops/lib/archive";
import {
  assertSafeKey,
  FORMAT,
  manifestHmac,
  NAME_PATTERN,
  secretFingerprint,
  setName,
  signManifest,
  verifySet,
  writeSums,
  type Manifest,
} from "@/ops/lib/manifest";
import { mediaKey } from "@/ops/lib/mediaStore";

const record = (
  filename: string,
  prefix: string | null = null,
  objectKey: string | null = null,
) => ({ filename, prefix, objectKey });

describe("media keys", () => {
  it("are plain file names on disk, whatever the record stores", () => {
    expect(mediaKey(record("a.jpg", "cms/x", "site"), "local", "cms/x")).toBe(
      "a.jpg",
    );
  });

  it("are under the stored folder on S3", () => {
    expect(mediaKey(record("a.jpg", "cms/x"), "s3", "cms/y")).toBe(
      "cms/x/a.jpg",
    );
    expect(mediaKey(record("a.jpg", "cms/x", "abc"), "s3", "cms/y")).toBe(
      "cms/x/abc/a.jpg",
    );
  });

  it("fall back to the instance prefix on S3", () => {
    expect(mediaKey(record("a.jpg"), "s3", "cms/y")).toBe("cms/y/a.jpg");
    expect(mediaKey(record("a.jpg", "../.."), "s3", "cms/y")).toBe(
      "cms/y/a.jpg",
    );
  });

  it("never name a file outside the store", () => {
    expect(mediaKey(record("a.jpg", "/x/../y\\z"), "s3", "cms")).toBe(
      "x/y/z/a.jpg",
    );
    for (const name of ["../a.jpg", "a/b.jpg", ".."]) {
      expect(() => mediaKey(record(name), "local", "cms")).toThrow(/Unsafe/);
    }
    for (const key of ["", "/a", "a//b", "a/../b", "./a", "a\\b", "a\0b"]) {
      expect(() => assertSafeKey(key), JSON.stringify(key)).toThrow(/Unsafe/);
    }
  });
});

describe("backup sets", () => {
  it("are named by instance and time of the snapshot", () => {
    const name = setName("client-a", new Date("2026-03-04T05:06:07.890Z"));
    expect(name).toMatch(/^cms-client-a-20260304T050607Z-[0-9a-f]{6}$/);
    expect(NAME_PATTERN.exec(name)?.[1]).toBe("client-a");
  });

  it("prove the secret without containing it, differently in every set", () => {
    const one = secretFingerprint("secret-one", "cms-a");
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(secretFingerprint("secret-one", "cms-a")).toBe(one);
    expect(secretFingerprint("secret-two", "cms-a")).not.toBe(one);
    expect(secretFingerprint("secret-one", "cms-b")).not.toBe(one);
  });
});

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

const SECRET = "unit-secret";
const NAME = "cms-unit-20260304T050607Z-abcdef";
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** A small but complete set, signed with `SECRET`. */
async function madeSet(media = "a.jpg", format: number = FORMAT) {
  const root = mkdtempSync(path.join(tmpdir(), "cms-set-"));
  folders.push(root);
  const folder = path.join(root, NAME);
  mkdirSync(path.join(folder, "media"), { recursive: true });
  writeFileSync(path.join(folder, "database.dump"), "dump");
  writeFileSync(path.join(folder, "media", media), "file");
  const manifest = {
    format,
    name: NAME,
    label: "scheduled",
    takenAt: "2026-03-04T05:06:07.000Z",
    secretFingerprint: secretFingerprint(SECRET, NAME),
    database: { size: 4, sha256: sha256("dump") },
    media: [{ key: media, size: 4, sha256: sha256("file"), type: null }],
  } as unknown as Manifest;
  writeFileSync(path.join(folder, "manifest.json"), JSON.stringify(manifest));
  await signManifest(folder, SECRET);
  await writeSums(folder, manifest);
  return { folder, manifest };
}

describe("a set", () => {
  it("is format 2, and verifies with the secret it was made with", async () => {
    expect(FORMAT).toBe(2);
    const { folder } = await madeSet();
    await expect(verifySet(folder, { secret: SECRET })).resolves.toMatchObject({
      name: NAME,
    });
    await expect(verifySet(folder, { secret: "another" })).rejects.toThrow(
      /PAYLOAD_SECRET differs/,
    );
  });

  it("may hold any file name without a newline", async () => {
    for (const name of [
      "How to link to us.jpg",
      "line\u2028separator.jpg",
      "paragraph\u2029separator.jpg",
      "carriage\rreturn.jpg",
      "گزارش پروژه.jpg",
    ]) {
      const { folder } = await madeSet(name);
      await expect(
        verifySet(folder, { secret: SECRET }),
        JSON.stringify(name),
      ).resolves.toBeDefined();
    }
  });

  it("is refused when its manifest was changed, with new checksums", async () => {
    const { folder, manifest } = await madeSet();
    const changed = { ...manifest, label: "upgrade" as const };
    writeFileSync(path.join(folder, "manifest.json"), JSON.stringify(changed));
    await writeSums(folder, changed);
    await expect(verifySet(folder, { secret: SECRET })).rejects.toThrow(
      /does not match manifest\.json/,
    );
  });

  it.each(["", "not a checksum\n", `${"0".repeat(64)}\n`])(
    "is refused with %j as its manifest.hmac",
    async (content) => {
      const { folder, manifest } = await madeSet();
      writeFileSync(path.join(folder, "manifest.hmac"), content);
      await writeSums(folder, manifest);
      await expect(verifySet(folder, { secret: SECRET })).rejects.toThrow(
        /does not match manifest\.json/,
      );
    },
  );

  it("is refused when anything follows the value in manifest.hmac", async () => {
    const { folder, manifest } = await madeSet();
    const file = path.join(folder, "manifest.hmac");
    writeFileSync(file, `${readFileSync(file, "utf8").trim()}zz\n`);
    await writeSums(folder, manifest);
    await expect(verifySet(folder, { secret: SECRET })).rejects.toThrow(
      /does not match manifest\.json/,
    );
  });

  it.each([1, 3])("of format %i is refused", async (format) => {
    const { folder } = await madeSet("a.jpg", format);
    await expect(verifySet(folder, { secret: SECRET })).rejects.toThrow(
      `Backup format ${format} is not supported`,
    );
  });

  it("has a value bound to the content, unlike the secret check", () => {
    const one = manifestHmac(SECRET, Buffer.from("manifest"));
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(manifestHmac(SECRET, Buffer.from("manifest "))).not.toBe(one);
    expect(manifestHmac("another", Buffer.from("manifest"))).not.toBe(one);
    expect(manifestHmac(SECRET, Buffer.from(NAME))).not.toBe(
      secretFingerprint(SECRET, NAME),
    );
  });

  it("is restored only under its own name, with its own record", () => {
    const manifest = {
      name: NAME,
      takenAt: "2026-03-04T05:06:07.000Z",
      label: "scheduled" as const,
    };
    const record = { ...manifest, size: 1, sha256: "" };
    expect(() => checkIdentity(manifest, `/x/${NAME}`)).not.toThrow();
    expect(() => checkIdentity(manifest, `/x/${NAME}`, record)).not.toThrow();
    expect(() => checkIdentity(manifest, "/x/renamed")).toThrow(/own name/);
    for (const change of [
      { name: "cms-unit-20260304T050607Z-000000" },
      { takenAt: "2026-03-05T05:06:07.000Z" },
      { label: "upgrade" as const },
    ]) {
      expect(() =>
        checkIdentity(manifest, `/x/${NAME}`, { ...record, ...change }),
      ).toThrow(/record beside the set/);
    }
  });
});

describe("the record beside an encrypted set", () => {
  it("is copied with its own fields only, whatever else it holds", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "cms-record-"));
    folders.push(root);
    const file = path.join(root, `${NAME}.tar.age`);
    writeFileSync(file, "sealed");
    const record = {
      name: NAME,
      takenAt: "2026-03-04T05:06:07.000Z",
      label: "scheduled",
      size: 6,
      sha256: sha256("sealed"),
    };
    writeFileSync(
      `${file}.json`,
      JSON.stringify({
        ...record,
        media: [{ key: "private-name.jpg" }],
        tables: { media: { rows: 1 } },
        settings: { bucket: "private-bucket" },
        secretFingerprint: "0".repeat(64),
      }),
    );
    const copies = path.join(root, "copies");
    await copySealed(file, copies);
    expect(
      JSON.parse(
        readFileSync(path.join(copies, `${NAME}.tar.age.json`), "utf8"),
      ),
    ).toEqual(record);
  });
});
