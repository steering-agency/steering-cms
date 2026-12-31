import { postgresAdapter } from "@payloadcms/db-postgres";
import { multiTenantPlugin } from "@payloadcms/plugin-multi-tenant";
import { en } from "@payloadcms/translations/languages/en";
import { fa } from "@payloadcms/translations/languages/fa";
import path from "path";
import { buildConfig } from "payload";
import { fileURLToPath } from "url";
import sharp from "sharp";

import { LOCKS_SLUG, lockedDocumentsAccess } from "./access/lockedDocuments";
import { isSuperAdmin, superAdminOnly, type AccessUser } from "./access/roles";
import { ApiTokens } from "./collections/core/ApiTokens";
import { Categories } from "./collections/core/Categories";
import { Media } from "./collections/core/Media";
import { Pages } from "./collections/core/Pages";
import { Posts } from "./collections/core/Posts";
import { Redirects } from "./collections/core/Redirects";
import { Sites } from "./collections/core/Sites";
import { Users } from "./collections/core/Users";
import { buildExtensionCollections } from "./collections/extensions";
import { registerContentWorkflows } from "./content/register";
import { applyDefaultRequestLanguage } from "./endpoints/defaultRequestLanguage";
import { applySafeRestore } from "./endpoints/restoreAsDraft";
import { healthz } from "./endpoints/healthz";
import { previewContent } from "./endpoints/previewContent";
import { readyz } from "./endpoints/readyz";
import { env } from "./env";
import { applyRichTextChecks, defaultEditor } from "./fields/richText";
import { ignoreForeignLocks } from "./hooks/ignoreForeignLocks";
import { transactionalCloudMedia } from "./hooks/cloudMediaWrites";
import { fixedSite } from "./hooks/keepSite";
import { noLanguageFallback } from "./hooks/noLanguageFallback";
import { readOwnLanguageOnly } from "./hooks/readOwnLanguageOnly";
import { refuseSingleLanguagePublish } from "./hooks/refuseSingleLanguagePublish";
import { Footer } from "./globals/Footer";
import { Navigation } from "./globals/Navigation";
import { SiteSettings } from "./globals/SiteSettings";
import { setUpJobMaintenance } from "./jobs/maintenance";
import { revalidateSiteTask } from "./jobs/revalidateSite.task";
import { surviveDroppedConnections } from "./lib/databaseConnections";
import { isHeld } from "./lib/outboundHold";
import { restoreWording } from "./lib/restoreWording";
import { strictCommits, wholeBulkEdits } from "./lib/transactionIntegrity";
import { keepPublishedVersion } from "./lib/versionRetention";

const filename = fileURLToPath(import.meta.url);
const dirname = path.dirname(filename);

const storageEnabled = Boolean(env.MEDIA_STORAGE_BUCKET);

const config = buildConfig({
  secret: env.PAYLOAD_SECRET,
  serverURL: env.CMS_PUBLIC_URL,
  admin: {
    user: "users",
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  cors: env.CMS_CORS_ORIGINS,
  csrf: [env.CMS_PUBLIC_URL, ...env.CMS_CORS_ORIGINS],
  graphQL: { disable: true },
  // A restored copy, for example, must not report to anyone.
  telemetry: false,
  db: keepPublishedVersion(
    strictCommits(
      postgresAdapter({
        pool: { connectionString: env.DATABASE_URI },
        push: false,
        // A mistyped database name must fail, not create an empty database.
        disableCreateDatabase: true,
        migrationDir: path.resolve(dirname, "migrations"),
        localesSuffix: "_localized",
      }),
    ),
  ),
  editor: defaultEditor,
  sharp,
  // Payload only supports upload limits globally; `media` is the sole upload
  // collection. Oversized files are rejected with HTTP 413.
  upload: { limits: { fileSize: env.MEDIA_MAX_FILE_BYTES } },
  typescript: {
    outputFile: path.resolve(dirname, "payload-types.ts"),
  },
  localization: {
    locales: [
      { code: "fa", label: "فارسی", rtl: true },
      { code: "en", label: "English" },
    ],
    defaultLocale: env.CMS_DEFAULT_LOCALE,
    // An empty field stays empty; it is never filled from the other language.
    fallback: false,
  },
  i18n: {
    supportedLanguages: { fa, en },
    fallbackLanguage: "en",
    translations: restoreWording,
  },
  collections: [
    Sites,
    Users,
    ApiTokens,
    Categories,
    Media,
    Pages,
    Posts,
    Redirects,
    SiteSettings,
    Navigation,
    Footer,
    ...buildExtensionCollections(env.CMS_EXTENSIONS),
  ],
  endpoints: [healthz, readyz, previewContent],
  onInit: async (payload) => {
    surviveDroppedConnections(payload);
    await setUpJobMaintenance(payload);
  },
  jobs: {
    tasks: [revalidateSiteTask],
    autoRun: [{ cron: "*/5 * * * * *", queue: "default", limit: 20 }],
    shouldAutoRun: async (payload) =>
      env.CMS_JOBS_AUTORUN && !(await isHeld(payload)),
    deleteJobOnComplete: false,
    access: {
      run: async ({ req }) =>
        superAdminOnly({ req }) && !(await isHeld(req.payload)),
      queue: superAdminOnly,
      cancel: superAdminOnly,
    },
    jobsCollectionOverrides: ({ defaultJobsCollection }) => ({
      ...defaultJobsCollection,
      access: {
        read: superAdminOnly,
        create: () => false,
        update: () => false,
        delete: () => false,
      },
    }),
  },
  plugins: [
    multiTenantPlugin({
      tenantsSlug: "sites",
      tenantField: { name: "site" },
      tenantsArrayField: {
        arrayFieldName: "sites",
        arrayTenantFieldName: "site",
        includeDefaultField: false,
      },
      userHasAccessToAllTenants: (user) => isSuperAdmin(user as AccessUser),
      collections: {
        pages: {},
        posts: {},
        media: {},
        categories: {},
        redirects: {},
        projects: {},
        "site-settings": { isGlobal: true },
        navigation: { isGlobal: true },
        footer: { isGlobal: true },
      },
    }),
    transactionalCloudMedia({
      enabled: storageEnabled,
      alwaysInsertFields: true,
      bucket: env.MEDIA_STORAGE_BUCKET ?? "unused",
      config: {
        endpoint: env.MEDIA_STORAGE_ENDPOINT,
        region: env.MEDIA_STORAGE_REGION,
        forcePathStyle: env.MEDIA_STORAGE_FORCE_PATH_STYLE,
        credentials: {
          accessKeyId: env.MEDIA_STORAGE_ACCESS_KEY_ID ?? "",
          secretAccessKey: env.MEDIA_STORAGE_SECRET_ACCESS_KEY ?? "",
        },
      },
      collections: {
        media: {
          prefix: env.instancePrefix,
          ...(env.MEDIA_PUBLIC_BASE_URL
            ? {
                disablePayloadAccessControl: true as const,
                generateFileURL: ({ filename, prefix }) =>
                  `${env.MEDIA_PUBLIC_BASE_URL}/${prefix ?? ""}/${filename}`,
              }
            : {}),
        },
      },
    }),
    fixedSite,
    wholeBulkEdits,
  ],
});

/**
 * Payload adds its lock collection after plugins have run, so edit locks can
 * only be scoped on the finished config. The other rules are applied here so
 * that they cover whatever the finished config holds.
 */
export default config.then((sanitized) => {
  for (const collection of sanitized.collections) {
    if (collection.slug === LOCKS_SLUG) {
      Object.assign(collection.access, lockedDocumentsAccess);
    } else if (!collection.slug.startsWith("payload-")) {
      collection.hooks.beforeOperation.unshift(
        refuseSingleLanguagePublish,
        noLanguageFallback,
      );
      collection.hooks.beforeOperation.push(ignoreForeignLocks);
      collection.hooks.beforeRead.unshift(readOwnLanguageOnly);
    }
  }
  applySafeRestore(sanitized);
  registerContentWorkflows(sanitized);
  applyRichTextChecks(sanitized);
  // Last: it wraps the endpoints added above too.
  applyDefaultRequestLanguage(sanitized);
  return sanitized;
});
