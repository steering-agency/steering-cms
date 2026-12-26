import { describe, expect, it } from "vitest";
import {
  assertSafeKey,
  NAME_PATTERN,
  secretFingerprint,
  setName,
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
