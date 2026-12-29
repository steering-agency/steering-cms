import "dotenv/config";
import { z } from "zod";
import { EXTENSION_KEYS } from "@/collections/extensions/keys";
import { LOCALE_CODES } from "@/lib/locales";

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v === "") return fallback;
      return ["1", "true", "yes", "on"].includes(v.toLowerCase());
    });

const isLoopbackHost = (host: string): boolean =>
  host === "localhost" ||
  host.endsWith(".localhost") ||
  host === "[::1]" ||
  /^127(\.\d{1,3}){3}$/.test(host);

/** Integer env var where unset or empty means `fallback`. */
const int = (fallback: number, min: number) =>
  z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.coerce.number().int().min(min).default(fallback),
  );

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

const optionalUrl = optionalString.refine(
  (v) =>
    v === undefined || /^https?:\/\/[^/]+.*[^/]$|^https?:\/\/[^/]+$/.test(v),
  "must be an http(s) URL without a trailing slash",
);

const schema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PAYLOAD_SECRET: z.string().min(32, "must be at least 32 characters"),
    DATABASE_URI: z
      .string()
      .regex(/^postgres(ql)?:\/\//, "must be a postgres:// URL"),
    CMS_PUBLIC_URL: z.string().url(),
    // Read by the Postgres adapter, which drops the database on connect.
    PAYLOAD_DROP_DATABASE: bool(false),
    CMS_INSTANCE_ID: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "must be a lowercase slug"),
    CMS_EXTENSIONS: csv,
    // The language a request without one reads and writes, and the one slugs
    // are made from.
    CMS_DEFAULT_LOCALE: z.preprocess(
      (v) => (v === "" ? undefined : v),
      z.enum(LOCALE_CODES).default("fa"),
    ),
    CMS_CORS_ORIGINS: csv,
    CMS_JOBS_AUTORUN: bool(true),
    MEDIA_STORAGE_ENDPOINT: optionalString.refine(
      (v) =>
        v === undefined ||
        (URL.canParse(v) && ["http:", "https:"].includes(new URL(v).protocol)),
      "must be an http(s) URL",
    ),
    MEDIA_STORAGE_REGION: z.string().default("us-east-1"),
    MEDIA_STORAGE_BUCKET: optionalString,
    MEDIA_STORAGE_ACCESS_KEY_ID: optionalString,
    MEDIA_STORAGE_SECRET_ACCESS_KEY: optionalString,
    MEDIA_STORAGE_FORCE_PATH_STYLE: bool(false),
    MEDIA_STORAGE_PREFIX: optionalString,
    MEDIA_PUBLIC_BASE_URL: optionalUrl,
    // Where `ops:backup` writes its sets.
    BACKUP_DIR: z.preprocess(
      (v) => (v === "" ? undefined : v),
      z.string().default("backups"),
    ),
    // An `age` public key, classic or post-quantum. Backup sets are encrypted
    // to it.
    BACKUP_AGE_RECIPIENT: z.preprocess(
      (v) => (v === "" ? undefined : v),
      z
        .string()
        .regex(/^age1[0-9a-z]{58,}$/, "expected an age public key (age1…)")
        .optional(),
    ),
    // Where encrypted sets are copied to: storage off this host.
    BACKUP_COPY_DIR: optionalString,
    // The commit an image was built from, noted in each backup.
    APP_REVISION: optionalString,
    PREVIEW_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(600),
    // At most two minutes, so that job recovery's 15 minute limit holds whatever
    // each process is configured with.
    WEBHOOK_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .max(120_000)
      .default(5000),
    // How long finished jobs are kept.
    CMS_JOBS_KEEP_SUCCEEDED_DAYS: int(30, 1),
    CMS_JOBS_KEEP_FAILED_DAYS: int(90, 1),
    MEDIA_MAX_FILE_BYTES: int(50 * 1024 * 1024, 1),
    // Requests per minute per client IP. 0 disables a bucket.
    RATE_LIMIT_AUTH_PER_MINUTE: int(10, 0),
    RATE_LIMIT_PREVIEW_PER_MINUTE: int(120, 0),
    RATE_LIMIT_TOKEN_PER_MINUTE: int(600, 0),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV === "production") {
      const url = URL.canParse(value.CMS_PUBLIC_URL)
        ? new URL(value.CMS_PUBLIC_URL)
        : null;
      // Login cookies are only marked Secure for an https URL.
      if (url?.protocol === "http:" && !isLoopbackHost(url.hostname)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["CMS_PUBLIC_URL"],
          message: "must use https:// in production, except for localhost",
        });
      }
      if (value.PAYLOAD_DROP_DATABASE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["PAYLOAD_DROP_DATABASE"],
          message: "not allowed in production",
        });
      }
    }
    if (value.MEDIA_STORAGE_BUCKET) {
      for (const key of [
        "MEDIA_STORAGE_ACCESS_KEY_ID",
        "MEDIA_STORAGE_SECRET_ACCESS_KEY",
      ] as const) {
        if (!value[key]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: "required when MEDIA_STORAGE_BUCKET is set",
          });
        }
      }
    }
    // Without a bucket the other settings would be ignored, and uploads would
    // quietly go to local disk.
    if (!value.MEDIA_STORAGE_BUCKET) {
      const given = (
        [
          "MEDIA_STORAGE_ENDPOINT",
          "MEDIA_STORAGE_ACCESS_KEY_ID",
          "MEDIA_STORAGE_SECRET_ACCESS_KEY",
          "MEDIA_PUBLIC_BASE_URL",
        ] as const
      ).filter((key) => value[key]);
      if (given.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["MEDIA_STORAGE_BUCKET"],
          message: `required when ${given.join(", ")} is set`,
        });
      }
    }
    if (value.BACKUP_COPY_DIR && !value.BACKUP_AGE_RECIPIENT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["BACKUP_AGE_RECIPIENT"],
        message:
          "required with BACKUP_COPY_DIR: only encrypted sets are copied",
      });
    }
    for (const key of value.CMS_EXTENSIONS) {
      if (!(EXTENSION_KEYS as readonly string[]).includes(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["CMS_EXTENSIONS"],
          message: `unknown extension "${key}" (known: ${EXTENSION_KEYS.join(", ")})`,
        });
      }
    }
  });

export type Env = z.infer<typeof schema> & { instancePrefix: string };

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map(
      (issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`,
    );
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  const data = result.data;
  return {
    ...data,
    instancePrefix: data.MEDIA_STORAGE_PREFIX ?? data.CMS_INSTANCE_ID,
  };
}

const SERVER_KEY = "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY";

/**
 * Why a production server may not start, or `null`. Without its own key, every
 * installation of an image would share the one built into it. Only the running
 * server asks: the migrate image and `next build` load this file too.
 */
export function serverKeyProblem(
  source: Record<string, string | undefined> = process.env,
): string | null {
  if (source.NODE_ENV !== "production") return null;
  const key = source[SERVER_KEY] ?? "";
  const bytes = Buffer.from(key, "base64").length;
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(key) && [16, 24, 32].includes(bytes)) {
    return null;
  }
  return `${SERVER_KEY} is required in production: a base64 AES key of this installation's own. Make one with \`openssl rand -base64 32\`.`;
}

/** The only place that reads process.env. */
export const env: Env = parseEnv(process.env);
