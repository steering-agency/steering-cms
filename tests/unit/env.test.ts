import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEnv, serverKeyProblem } from "@/env";

const base = {
  PAYLOAD_SECRET: "x".repeat(40),
  DATABASE_URI: "postgres://user:pass@localhost:5432/cms",
  CMS_PUBLIC_URL: "https://cms.example.com",
  CMS_INSTANCE_ID: "unit",
};

const production = (overrides: Record<string, string>) => () =>
  parseEnv({ ...base, NODE_ENV: "production", ...overrides });

describe("production environment guards", () => {
  it("refuses http for a non-local address", () => {
    for (const url of [
      "http://cms.example.com",
      "HTTP://cms.example.com",
      "http://10.0.0.5:3000",
      "http://localhost.example.com",
      "http://127.example.com",
    ]) {
      expect(production({ CMS_PUBLIC_URL: url }), url).toThrow(
        /CMS_PUBLIC_URL/,
      );
    }
  });

  it("allows https, and http on localhost", () => {
    for (const url of [
      "https://cms.example.com",
      "http://localhost:3000",
      "http://app.localhost",
      "http://127.0.0.1:3000",
      "http://[::1]:3000",
    ]) {
      expect(production({ CMS_PUBLIC_URL: url }), url).not.toThrow();
    }
  });

  it("refuses PAYLOAD_DROP_DATABASE", () => {
    expect(production({ PAYLOAD_DROP_DATABASE: "true" })).toThrow(
      /PAYLOAD_DROP_DATABASE/,
    );
    expect(production({ PAYLOAD_DROP_DATABASE: "false" })).not.toThrow();
  });

  it("leaves development alone", () => {
    expect(() =>
      parseEnv({
        ...base,
        CMS_PUBLIC_URL: "http://cms.example.com",
        PAYLOAD_DROP_DATABASE: "true",
      }),
    ).not.toThrow();
  });
});

describe("default content language", () => {
  const locale = (value?: string) => () =>
    parseEnv({ ...base, CMS_DEFAULT_LOCALE: value }).CMS_DEFAULT_LOCALE;

  it("is Persian unless set", () => {
    expect(locale()()).toBe("fa");
    expect(locale("")()).toBe("fa");
    expect(locale("en")()).toBe("en");
    expect(locale("fa")()).toBe("fa");
  });

  it("is one of the two content languages", () => {
    for (const value of ["de", "EN", "all"]) {
      expect(locale(value), value).toThrow(/CMS_DEFAULT_LOCALE/);
    }
  });
});

describe("webhook timeout", () => {
  const timeout = (value: string) => () =>
    parseEnv({ ...base, WEBHOOK_TIMEOUT_MS: value });

  it("accepts two minutes and refuses anything longer", () => {
    expect(timeout("120000")().WEBHOOK_TIMEOUT_MS).toBe(120_000);
    for (const value of ["120001", "3600000"]) {
      expect(timeout(value), value).toThrow(/WEBHOOK_TIMEOUT_MS/);
      expect(production({ WEBHOOK_TIMEOUT_MS: value }), value).toThrow(
        /WEBHOOK_TIMEOUT_MS/,
      );
    }
  });

  it("is five seconds when not set", () => {
    expect(parseEnv(base).WEBHOOK_TIMEOUT_MS).toBe(5000);
  });
});

describe("media storage settings", () => {
  const storage = {
    MEDIA_STORAGE_BUCKET: "cms-media",
    MEDIA_STORAGE_ACCESS_KEY_ID: "app",
    MEDIA_STORAGE_SECRET_ACCESS_KEY: "app-secret",
  };
  const parse = (values: Record<string, string>) => () =>
    parseEnv({ ...base, ...values });

  it("accepts local disk, and a bucket with its key", () => {
    expect(parse({})).not.toThrow();
    expect(parse(storage)).not.toThrow();
    for (const url of ["http://minio:9000", "https://s3.example.com"]) {
      expect(
        parse({ ...storage, MEDIA_STORAGE_ENDPOINT: url }),
        url,
      ).not.toThrow();
    }
  });

  it("refuses an endpoint that is not an http(s) URL", () => {
    for (const url of ["minio:9000", "s3://cms-media", "not a url"]) {
      expect(parse({ ...storage, MEDIA_STORAGE_ENDPOINT: url }), url).toThrow(
        /MEDIA_STORAGE_ENDPOINT/,
      );
    }
  });

  it("refuses storage settings without a bucket", () => {
    for (const [name, value] of [
      ["MEDIA_STORAGE_ENDPOINT", "http://minio:9000"],
      ["MEDIA_STORAGE_ACCESS_KEY_ID", "app"],
      ["MEDIA_STORAGE_SECRET_ACCESS_KEY", "app-secret"],
      ["MEDIA_PUBLIC_BASE_URL", "https://media.example.com"],
    ] as const) {
      expect(parse({ [name]: value }), name).toThrow(
        new RegExp(`MEDIA_STORAGE_BUCKET: required when ${name} is set`),
      );
    }
    // Set but empty is how Compose passes a variable that is not set.
    expect(
      parse({ MEDIA_STORAGE_ENDPOINT: "", MEDIA_STORAGE_ACCESS_KEY_ID: "" }),
    ).not.toThrow();
  });
});

describe("backup settings", () => {
  const recipient = `age1${"q".repeat(58)}`;
  const parse = (values: Record<string, string>) => () =>
    parseEnv({ ...base, ...values });

  it("accepts a public key, and a copy folder with one", () => {
    expect(parse({ BACKUP_AGE_RECIPIENT: recipient })).not.toThrow();
    // Newer `age-keygen` releases make longer, post-quantum keys.
    expect(
      parse({ BACKUP_AGE_RECIPIENT: `age1pq1${"q".repeat(1952)}` }),
    ).not.toThrow();
    expect(
      parse({ BACKUP_AGE_RECIPIENT: recipient, BACKUP_COPY_DIR: "/offsite" }),
    ).not.toThrow();
  });

  it("refuses to copy sets that would not be encrypted", () => {
    expect(parse({ BACKUP_COPY_DIR: "/offsite" })).toThrow(
      /BACKUP_AGE_RECIPIENT/,
    );
  });

  it("refuses a private key or anything else where the public key goes", () => {
    for (const value of ["AGE-SECRET-KEY-1QQQ", "age1short", "ssh-ed25519 A"]) {
      expect(parse({ BACKUP_AGE_RECIPIENT: value }), value).toThrow(
        /BACKUP_AGE_RECIPIENT/,
      );
    }
  });
});

describe("server action key", () => {
  const check = (key?: string, mode = "production") =>
    serverKeyProblem({
      NODE_ENV: mode,
      NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: key,
    });

  it("accepts a base64 AES key of each length", () => {
    for (const bytes of [16, 24, 32]) {
      expect(check(Buffer.alloc(bytes, 7).toString("base64"))).toBeNull();
    }
  });

  it("refuses a missing or unusable key in production", () => {
    for (const key of [
      undefined,
      "",
      "not base64!",
      Buffer.alloc(8).toString("base64"),
      Buffer.alloc(33).toString("base64"),
    ]) {
      expect(check(key), String(key)).toContain("openssl rand -base64 32");
    }
  });

  it("asks for none outside production", () => {
    expect(check(undefined, "development")).toBeNull();
    expect(check(undefined, "test")).toBeNull();
  });
});

describe("login cookie", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const cookiesFor = async (url: string) => {
    vi.stubEnv("CMS_PUBLIC_URL", url);
    vi.resetModules();
    const { Users } = await import("@/collections/core/Users");
    return (Users.auth as { cookies: unknown }).cookies;
  };

  it("is Secure for an https URL only", async () => {
    expect(await cookiesFor("https://cms.example.com")).toEqual({
      secure: true,
      sameSite: "Lax",
    });
    expect(await cookiesFor("http://localhost:3000")).toEqual({
      secure: false,
      sameSite: "Lax",
    });
  });
});
