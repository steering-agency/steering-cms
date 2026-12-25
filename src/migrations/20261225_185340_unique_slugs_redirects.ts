import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

import { findDuplicates, formatDuplicate } from '../ops/lib/duplicates'

// Hand-written around the generated statements: the lock timeout, the trigger,
// the backfill, the duplicate check and their removal in `down`.

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  // Give up rather than queue every other query behind a table lock.
  await db.execute(sql`SET LOCAL lock_timeout = '30s'`)

  await db.execute(sql`
   ALTER TABLE "pages_localized" ADD COLUMN "slug_key" varchar;
  ALTER TABLE "_pages_v_localized" ADD COLUMN "version_slug_key" varchar;
  ALTER TABLE "posts_localized" ADD COLUMN "slug_key" varchar;
  ALTER TABLE "_posts_v_localized" ADD COLUMN "version_slug_key" varchar;
  ALTER TABLE "projects_localized" ADD COLUMN "slug_key" varchar;
  ALTER TABLE "_projects_v_localized" ADD COLUMN "version_slug_key" varchar;`)

  // `slug_key` is `<site>:<slug>` for the rows of a published document and NULL
  // otherwise, so the unique indexes below only compare live URLs.
  await db.execute(sql`
   CREATE FUNCTION set_live_slug_key() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE live_site integer;
  BEGIN
    EXECUTE format(
      'SELECT site_id FROM %I.%I WHERE id = $1 AND _status = ''published''',
      TG_TABLE_SCHEMA, TG_ARGV[0]) INTO live_site USING NEW._parent_id;
    NEW.slug_key := live_site || ':' || NULLIF(NEW.slug, '');
    RETURN NEW;
  END $$;
  CREATE TRIGGER "pages_live_slug_key" BEFORE INSERT OR UPDATE ON "pages_localized"
    FOR EACH ROW EXECUTE FUNCTION set_live_slug_key('pages');
  CREATE TRIGGER "posts_live_slug_key" BEFORE INSERT OR UPDATE ON "posts_localized"
    FOR EACH ROW EXECUTE FUNCTION set_live_slug_key('posts');
  CREATE TRIGGER "projects_live_slug_key" BEFORE INSERT OR UPDATE ON "projects_localized"
    FOR EACH ROW EXECUTE FUNCTION set_live_slug_key('projects');
  UPDATE "pages_localized" SET "slug" = "slug";
  UPDATE "posts_localized" SET "slug" = "slug";
  UPDATE "projects_localized" SET "slug" = "slug";`)

  // Never rename or delete: report, and let the transaction undo everything.
  const duplicates = await findDuplicates(
    async (text) => (await db.execute(sql.raw(text))).rows,
    ['pages', 'posts', 'projects'],
  )
  if (duplicates.length > 0) {
    throw new Error(
      [
        'Duplicate slugs or redirects exist. Nothing was changed. Resolve them and migrate again:',
        ...duplicates.map(formatDuplicate),
      ].join('\n'),
    )
  }

  await db.execute(sql`
   CREATE UNIQUE INDEX "pages_slug_key_idx" ON "pages_localized" USING btree ("slug_key","_locale");
  CREATE INDEX "_pages_v_version_version_slug_key_idx" ON "_pages_v_localized" USING btree ("version_slug_key","_locale");
  CREATE UNIQUE INDEX "posts_slug_key_idx" ON "posts_localized" USING btree ("slug_key","_locale");
  CREATE INDEX "_posts_v_version_version_slug_key_idx" ON "_posts_v_localized" USING btree ("version_slug_key","_locale");
  CREATE UNIQUE INDEX "site_from_idx" ON "redirects" USING btree ("site_id","from");
  CREATE UNIQUE INDEX "projects_slug_key_idx" ON "projects_localized" USING btree ("slug_key","_locale");
  CREATE INDEX "_projects_v_version_version_slug_key_idx" ON "_projects_v_localized" USING btree ("version_slug_key","_locale");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // For development only. Production rolls the image back, never the schema.
  await db.execute(sql`
   DROP TRIGGER "pages_live_slug_key" ON "pages_localized";
  DROP TRIGGER "posts_live_slug_key" ON "posts_localized";
  DROP TRIGGER "projects_live_slug_key" ON "projects_localized";
  DROP FUNCTION set_live_slug_key();
  DROP INDEX "pages_slug_key_idx";
  DROP INDEX "_pages_v_version_version_slug_key_idx";
  DROP INDEX "posts_slug_key_idx";
  DROP INDEX "_posts_v_version_version_slug_key_idx";
  DROP INDEX "site_from_idx";
  DROP INDEX "projects_slug_key_idx";
  DROP INDEX "_projects_v_version_version_slug_key_idx";
  ALTER TABLE "pages_localized" DROP COLUMN "slug_key";
  ALTER TABLE "_pages_v_localized" DROP COLUMN "version_slug_key";
  ALTER TABLE "posts_localized" DROP COLUMN "slug_key";
  ALTER TABLE "_posts_v_localized" DROP COLUMN "version_slug_key";
  ALTER TABLE "projects_localized" DROP COLUMN "slug_key";
  ALTER TABLE "_projects_v_localized" DROP COLUMN "version_slug_key";`)
}
