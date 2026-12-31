import { sql, type MigrateUpArgs } from "@payloadcms/db-postgres";
import { navigationBackfillProblems } from "@/ops/lib/navigationBackfill";
import { backfillContentModel } from "@/ops/lib/backfillContentModel";

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    LOCK TABLE sites, pages, posts, projects, media, site_settings, navigation,
      navigation_items, navigation_items_localized, navigation_items_children,
      navigation_items_children_localized, navigation_rels, footer
      IN SHARE ROW EXCLUSIVE MODE;
  `);
  const problems = await navigationBackfillProblems(async (text) =>
    (await db.execute(sql.raw(text))).rows as Record<string, unknown>[],
  );
  if (problems.length) throw new Error(problems.join("\n"));

  await db.execute(sql`
   CREATE TYPE "public"."enum_categories_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum_categories_kind" AS ENUM('project', 'post');
  CREATE TYPE "public"."enum_media_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum_pages_blocks_card_grid_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum_pages_blocks_media_text_links_platform" AS ENUM('linkedin', 'instagram', 'x', 'facebook', 'youtube', 'telegram', 'website', 'behance', 'dribbble', 'aparat', 'whatsapp');
  CREATE TYPE "public"."enum_pages_blocks_media_text_image_side" AS ENUM('start', 'end');
  CREATE TYPE "public"."enum_pages_blocks_media_text_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum_pages_blocks_content_list_source" AS ENUM('projects', 'posts');
  CREATE TYPE "public"."enum_pages_blocks_content_list_mode" AS ENUM('chosen', 'latest');
  CREATE TYPE "public"."enum_pages_blocks_content_list_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum_pages_blocks_product_cards_items_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum_pages_blocks_product_cards_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum_pages_blocks_media_grid_layout" AS ENUM('single', 'pair', 'grid');
  CREATE TYPE "public"."enum_pages_blocks_video_image_side" AS ENUM('start', 'end');
  CREATE TYPE "public"."enum_pages_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum_pages_template" AS ENUM('standard', 'home', 'about', 'services', 'products', 'contact');
  CREATE TYPE "public"."enum__pages_v_blocks_card_grid_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum__pages_v_blocks_media_text_links_platform" AS ENUM('linkedin', 'instagram', 'x', 'facebook', 'youtube', 'telegram', 'website', 'behance', 'dribbble', 'aparat', 'whatsapp');
  CREATE TYPE "public"."enum__pages_v_blocks_media_text_image_side" AS ENUM('start', 'end');
  CREATE TYPE "public"."enum__pages_v_blocks_media_text_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum__pages_v_blocks_content_list_source" AS ENUM('projects', 'posts');
  CREATE TYPE "public"."enum__pages_v_blocks_content_list_mode" AS ENUM('chosen', 'latest');
  CREATE TYPE "public"."enum__pages_v_blocks_content_list_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum__pages_v_blocks_product_cards_items_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum__pages_v_blocks_product_cards_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum__pages_v_blocks_media_grid_layout" AS ENUM('single', 'pair', 'grid');
  CREATE TYPE "public"."enum__pages_v_blocks_video_image_side" AS ENUM('start', 'end');
  CREATE TYPE "public"."enum__pages_v_version_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum__pages_v_version_template" AS ENUM('standard', 'home', 'about', 'services', 'products', 'contact');
  CREATE TYPE "public"."enum_posts_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum__posts_v_version_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum_redirects_source" AS ENUM('manual');
  CREATE TYPE "public"."enum__redirects_v_version_source" AS ENUM('manual');
  CREATE TYPE "public"."enum__redirects_v_version_type" AS ENUM('301', '302');
  CREATE TYPE "public"."enum__redirects_v_version_locale" AS ENUM('fa', 'en');
  CREATE TYPE "public"."enum_site_settings_contacts_kind" AS ENUM('email', 'phone', 'whatsapp', 'telegram');
  CREATE TYPE "public"."enum_site_settings_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum_site_settings_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__site_settings_v_version_social_platform" AS ENUM('linkedin', 'instagram', 'x', 'facebook', 'youtube', 'telegram', 'website', 'behance', 'dribbble', 'aparat', 'whatsapp');
  CREATE TYPE "public"."enum__site_settings_v_version_contacts_kind" AS ENUM('email', 'phone', 'whatsapp', 'telegram');
  CREATE TYPE "public"."enum__site_settings_v_version_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum__site_settings_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__site_settings_v_published_locale" AS ENUM('fa', 'en');
  CREATE TYPE "public"."enum_navigation_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum_navigation_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__navigation_v_version_items_children_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum__navigation_v_version_items_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum__navigation_v_version_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum__navigation_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__navigation_v_published_locale" AS ENUM('fa', 'en');
  CREATE TYPE "public"."enum_footer_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum_footer_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__footer_v_version_columns_links_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum__footer_v_version_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum__footer_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__footer_v_published_locale" AS ENUM('fa', 'en');
  CREATE TYPE "public"."enum_projects_links_platform" AS ENUM('linkedin', 'instagram', 'x', 'facebook', 'youtube', 'telegram', 'website', 'behance', 'dribbble', 'aparat', 'whatsapp');
  CREATE TYPE "public"."enum_projects_blocks_media_text_links_platform" AS ENUM('linkedin', 'instagram', 'x', 'facebook', 'youtube', 'telegram', 'website', 'behance', 'dribbble', 'aparat', 'whatsapp');
  CREATE TYPE "public"."enum_projects_blocks_media_text_image_side" AS ENUM('start', 'end');
  CREATE TYPE "public"."enum_projects_blocks_media_text_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum_projects_blocks_media_grid_layout" AS ENUM('single', 'pair', 'grid');
  CREATE TYPE "public"."enum_projects_blocks_video_image_side" AS ENUM('start', 'end');
  CREATE TYPE "public"."enum_projects_languages" AS ENUM('en', 'fa');
  CREATE TYPE "public"."enum__projects_v_version_links_platform" AS ENUM('linkedin', 'instagram', 'x', 'facebook', 'youtube', 'telegram', 'website', 'behance', 'dribbble', 'aparat', 'whatsapp');
  CREATE TYPE "public"."enum__projects_v_blocks_media_text_links_platform" AS ENUM('linkedin', 'instagram', 'x', 'facebook', 'youtube', 'telegram', 'website', 'behance', 'dribbble', 'aparat', 'whatsapp');
  CREATE TYPE "public"."enum__projects_v_blocks_media_text_image_side" AS ENUM('start', 'end');
  CREATE TYPE "public"."enum__projects_v_blocks_media_text_button_type" AS ENUM('internal', 'external', 'path');
  CREATE TYPE "public"."enum__projects_v_blocks_media_grid_layout" AS ENUM('single', 'pair', 'grid');
  CREATE TYPE "public"."enum__projects_v_blocks_video_image_side" AS ENUM('start', 'end');
  CREATE TYPE "public"."enum__projects_v_version_languages" AS ENUM('en', 'fa');
  ALTER TYPE "public"."enum_site_settings_social_platform" ADD VALUE 'behance';
  ALTER TYPE "public"."enum_site_settings_social_platform" ADD VALUE 'dribbble';
  ALTER TYPE "public"."enum_site_settings_social_platform" ADD VALUE 'aparat';
  ALTER TYPE "public"."enum_site_settings_social_platform" ADD VALUE 'whatsapp';
  ALTER TYPE "public"."enum_navigation_items_children_type" ADD VALUE 'path';
  ALTER TYPE "public"."enum_navigation_items_type" ADD VALUE 'path';
  ALTER TYPE "public"."enum_footer_columns_links_type" ADD VALUE 'path';
  CREATE TABLE "categories_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum_categories_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "categories" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"site_id" integer,
  	"kind" "enum_categories_kind",
  	"order" numeric DEFAULT 0,
  	"approvals" jsonb,
  	"updated_by_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "categories_localized" (
  	"name" varchar,
  	"slug" varchar NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "media_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum_media_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "pages_blocks_hero" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"artwork_key" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_hero_localized" (
  	"title" varchar,
  	"note" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_card_grid_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"icon_key" varchar
  );
  
  CREATE TABLE "pages_blocks_card_grid_items_localized" (
  	"title" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_card_grid" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"button_type" "enum_pages_blocks_card_grid_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_card_grid_localized" (
  	"heading" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_media_text_text_parts" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "pages_blocks_media_text_text_parts_localized" (
  	"heading" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_media_text_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer
  );
  
  CREATE TABLE "pages_blocks_media_text_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"platform" "enum_pages_blocks_media_text_links_platform",
  	"url" varchar
  );
  
  CREATE TABLE "pages_blocks_media_text" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"artwork_key" varchar,
  	"image_side" "enum_pages_blocks_media_text_image_side" DEFAULT 'end',
  	"button_type" "enum_pages_blocks_media_text_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_media_text_localized" (
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_content_list_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "pages_blocks_content_list_items_localized" (
  	"title" varchar,
  	"description" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_content_list" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"source" "enum_pages_blocks_content_list_source",
  	"mode" "enum_pages_blocks_content_list_mode",
  	"limit" numeric,
  	"button_type" "enum_pages_blocks_content_list_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_content_list_localized" (
  	"heading" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_product_cards_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"style_key" varchar,
  	"button_type" "enum_pages_blocks_product_cards_items_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false
  );
  
  CREATE TABLE "pages_blocks_product_cards_items_localized" (
  	"name" varchar,
  	"tagline" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_product_cards" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"button_type" "enum_pages_blocks_product_cards_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_product_cards_localized" (
  	"heading" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_logo_strip_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar,
  	"image_id" integer,
  	"artwork_key" varchar
  );
  
  CREATE TABLE "pages_blocks_logo_strip" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_logo_strip_localized" (
  	"heading" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_timeline_entries" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"artwork_key" varchar
  );
  
  CREATE TABLE "pages_blocks_timeline_entries_localized" (
  	"title" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_timeline" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_timeline_localized" (
  	"heading" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_feature_groups_groups_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"artwork_key" varchar
  );
  
  CREATE TABLE "pages_blocks_feature_groups_groups_items_localized" (
  	"title" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_feature_groups_groups" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"icon_key" varchar,
  	"category_id" integer
  );
  
  CREATE TABLE "pages_blocks_feature_groups_groups_localized" (
  	"name" varchar,
  	"subtitle" varchar,
  	"body" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_feature_groups" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_media_grid_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer
  );
  
  CREATE TABLE "pages_blocks_media_grid" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"layout" "enum_pages_blocks_media_grid_layout",
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_video_text_parts" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "pages_blocks_video_text_parts_localized" (
  	"heading" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_blocks_video_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer
  );
  
  CREATE TABLE "pages_blocks_video" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"video_id" integer,
  	"poster_id" integer,
  	"artwork_key" varchar,
  	"image_side" "enum_pages_blocks_video_image_side" DEFAULT 'start',
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_blocks_video_localized" (
  	"transcript" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "pages_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum_pages_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "pages_numbers" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"number" numeric,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL
  );
  
  CREATE TABLE "pages_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"pages_id" integer,
  	"posts_id" integer,
  	"projects_id" integer,
  	"categories_id" integer
  );
  
  CREATE TABLE "_pages_v_blocks_hero" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"artwork_key" varchar,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_hero_localized" (
  	"title" varchar,
  	"note" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_card_grid_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"icon_key" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_card_grid_items_localized" (
  	"title" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_card_grid" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"button_type" "enum__pages_v_blocks_card_grid_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_card_grid_localized" (
  	"heading" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_media_text_text_parts" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_media_text_text_parts_localized" (
  	"heading" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_media_text_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_media_text_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"platform" "enum__pages_v_blocks_media_text_links_platform",
  	"url" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_media_text" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"artwork_key" varchar,
  	"image_side" "enum__pages_v_blocks_media_text_image_side" DEFAULT 'end',
  	"button_type" "enum__pages_v_blocks_media_text_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_media_text_localized" (
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_content_list_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_content_list_items_localized" (
  	"title" varchar,
  	"description" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_content_list" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"source" "enum__pages_v_blocks_content_list_source",
  	"mode" "enum__pages_v_blocks_content_list_mode",
  	"limit" numeric,
  	"button_type" "enum__pages_v_blocks_content_list_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_content_list_localized" (
  	"heading" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_product_cards_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"style_key" varchar,
  	"button_type" "enum__pages_v_blocks_product_cards_items_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_product_cards_items_localized" (
  	"name" varchar,
  	"tagline" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_product_cards" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"button_type" "enum__pages_v_blocks_product_cards_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_product_cards_localized" (
  	"heading" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_logo_strip_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"name" varchar,
  	"image_id" integer,
  	"artwork_key" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_logo_strip" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_logo_strip_localized" (
  	"heading" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_timeline_entries" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"artwork_key" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_timeline_entries_localized" (
  	"title" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_timeline" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_timeline_localized" (
  	"heading" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_feature_groups_groups_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"artwork_key" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_feature_groups_groups_items_localized" (
  	"title" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_feature_groups_groups" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"icon_key" varchar,
  	"category_id" integer,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_feature_groups_groups_localized" (
  	"name" varchar,
  	"subtitle" varchar,
  	"body" varchar,
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_feature_groups" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_media_grid_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_media_grid" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"layout" "enum__pages_v_blocks_media_grid_layout",
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_video_text_parts" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_video_text_parts_localized" (
  	"heading" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_blocks_video_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_video" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"video_id" integer,
  	"poster_id" integer,
  	"artwork_key" varchar,
  	"image_side" "enum__pages_v_blocks_video_image_side" DEFAULT 'start',
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_blocks_video_localized" (
  	"transcript" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_pages_v_version_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum__pages_v_version_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_pages_v_numbers" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"number" numeric,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL
  );
  
  CREATE TABLE "_pages_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"pages_id" integer,
  	"posts_id" integer,
  	"projects_id" integer,
  	"categories_id" integer
  );
  
  CREATE TABLE "posts_resources" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"url" varchar
  );
  
  CREATE TABLE "posts_resources_localized" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "posts_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum_posts_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_posts_v_version_resources" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"url" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_posts_v_version_resources_localized" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_posts_v_version_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum__posts_v_version_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_redirects_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_site_id" integer,
  	"version_source" "enum__redirects_v_version_source" DEFAULT 'manual',
  	"version_updated_by_id" integer,
  	"version_from" varchar NOT NULL,
  	"version_to" varchar NOT NULL,
  	"version_type" "enum__redirects_v_version_type" DEFAULT '301' NOT NULL,
  	"version_locale" "enum__redirects_v_version_locale",
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "site_settings_contacts" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"kind" "enum_site_settings_contacts_kind",
  	"value" varchar,
  	"url" varchar
  );
  
  CREATE TABLE "site_settings_contacts_localized" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "site_settings_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum_site_settings_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_site_settings_v_version_social" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"platform" "enum__site_settings_v_version_social_platform",
  	"url" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_site_settings_v_version_contacts" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"kind" "enum__site_settings_v_version_contacts_kind",
  	"value" varchar,
  	"url" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_site_settings_v_version_contacts_localized" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_site_settings_v_version_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum__site_settings_v_version_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_site_settings_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_site_id" integer,
  	"version_default_og_image_id" integer,
  	"version_contact_email" varchar,
  	"version_contact_phone" varchar,
  	"version_approvals" jsonb,
  	"version_updated_by_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "enum__site_settings_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"snapshot" boolean,
  	"published_locale" "enum__site_settings_v_published_locale",
  	"latest" boolean
  );
  
  CREATE TABLE "_site_settings_v_localized" (
  	"version_site_title" varchar,
  	"version_tagline" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "navigation_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum_navigation_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_navigation_v_version_items_children" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"type" "enum__navigation_v_version_items_children_type" DEFAULT 'internal',
  	"url" varchar,
  	"path" varchar,
  	"new_tab" boolean DEFAULT false,
  	"visible" boolean DEFAULT true,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_navigation_v_version_items_children_localized" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_navigation_v_version_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"type" "enum__navigation_v_version_items_type" DEFAULT 'internal',
  	"url" varchar,
  	"path" varchar,
  	"new_tab" boolean DEFAULT false,
  	"visible" boolean DEFAULT true,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_navigation_v_version_items_localized" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_navigation_v_version_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum__navigation_v_version_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_navigation_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_site_id" integer,
  	"version_approvals" jsonb,
  	"version_updated_by_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "enum__navigation_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"snapshot" boolean,
  	"published_locale" "enum__navigation_v_published_locale",
  	"latest" boolean
  );
  
  CREATE TABLE "_navigation_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"pages_id" integer,
  	"posts_id" integer,
  	"projects_id" integer,
  	"categories_id" integer
  );
  
  CREATE TABLE "footer_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum_footer_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_footer_v_version_columns_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"type" "enum__footer_v_version_columns_links_type" DEFAULT 'internal',
  	"url" varchar,
  	"path" varchar,
  	"new_tab" boolean DEFAULT false,
  	"visible" boolean DEFAULT true,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_footer_v_version_columns_links_localized" (
  	"label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_footer_v_version_columns" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_footer_v_version_columns_localized" (
  	"title" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_footer_v_version_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum__footer_v_version_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_footer_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_site_id" integer,
  	"version_approvals" jsonb,
  	"version_updated_by_id" integer,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "enum__footer_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"snapshot" boolean,
  	"published_locale" "enum__footer_v_published_locale",
  	"latest" boolean
  );
  
  CREATE TABLE "_footer_v_localized" (
  	"version_copyright" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_footer_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"pages_id" integer,
  	"posts_id" integer,
  	"projects_id" integer,
  	"categories_id" integer
  );
  
  CREATE TABLE "projects_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"platform" "enum_projects_links_platform",
  	"url" varchar
  );
  
  CREATE TABLE "projects_blocks_media_text_text_parts" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "projects_blocks_media_text_text_parts_localized" (
  	"heading" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "projects_blocks_media_text_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer
  );
  
  CREATE TABLE "projects_blocks_media_text_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"platform" "enum_projects_blocks_media_text_links_platform",
  	"url" varchar
  );
  
  CREATE TABLE "projects_blocks_media_text" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"artwork_key" varchar,
  	"image_side" "enum_projects_blocks_media_text_image_side" DEFAULT 'end',
  	"button_type" "enum_projects_blocks_media_text_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"block_name" varchar
  );
  
  CREATE TABLE "projects_blocks_media_text_localized" (
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "projects_blocks_media_grid_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer
  );
  
  CREATE TABLE "projects_blocks_media_grid" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"layout" "enum_projects_blocks_media_grid_layout",
  	"block_name" varchar
  );
  
  CREATE TABLE "projects_blocks_video_text_parts" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "projects_blocks_video_text_parts_localized" (
  	"heading" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "projects_blocks_video_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" integer
  );
  
  CREATE TABLE "projects_blocks_video" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"video_id" integer,
  	"poster_id" integer,
  	"artwork_key" varchar,
  	"image_side" "enum_projects_blocks_video_image_side" DEFAULT 'start',
  	"block_name" varchar
  );
  
  CREATE TABLE "projects_blocks_video_localized" (
  	"transcript" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "projects_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum_projects_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "_projects_v_version_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"platform" "enum__projects_v_version_links_platform",
  	"url" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_media_text_text_parts" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_media_text_text_parts_localized" (
  	"heading" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_projects_v_blocks_media_text_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_media_text_links" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"platform" "enum__projects_v_blocks_media_text_links_platform",
  	"url" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_media_text" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"artwork_key" varchar,
  	"image_side" "enum__projects_v_blocks_media_text_image_side" DEFAULT 'end',
  	"button_type" "enum__projects_v_blocks_media_text_button_type",
  	"button_url" varchar,
  	"button_path" varchar,
  	"button_new_tab" boolean DEFAULT false,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_media_text_localized" (
  	"button_label" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_projects_v_blocks_media_grid_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_media_grid" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"layout" "enum__projects_v_blocks_media_grid_layout",
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_video_text_parts" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_video_text_parts_localized" (
  	"heading" varchar,
  	"body" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_projects_v_blocks_video_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"image_id" integer,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_video" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"video_id" integer,
  	"poster_id" integer,
  	"artwork_key" varchar,
  	"image_side" "enum__projects_v_blocks_video_image_side" DEFAULT 'start',
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_projects_v_blocks_video_localized" (
  	"transcript" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_projects_v_version_languages" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "enum__projects_v_version_languages",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  ALTER TABLE "site_settings_social" ALTER COLUMN "platform" DROP NOT NULL;
  ALTER TABLE "site_settings_social" ALTER COLUMN "url" DROP NOT NULL;
  ALTER TABLE "navigation_items_children" ALTER COLUMN "type" DROP NOT NULL;
  ALTER TABLE "navigation_items_children_localized" ALTER COLUMN "label" DROP NOT NULL;
  ALTER TABLE "navigation_items" ALTER COLUMN "type" DROP NOT NULL;
  ALTER TABLE "navigation_items_localized" ALTER COLUMN "label" DROP NOT NULL;
  ALTER TABLE "footer_columns_links" ALTER COLUMN "type" DROP NOT NULL;
  ALTER TABLE "footer_columns_links_localized" ALTER COLUMN "label" DROP NOT NULL;
  ALTER TABLE "footer_columns_localized" ALTER COLUMN "title" DROP NOT NULL;
  ALTER TABLE "media" ADD COLUMN "decorative" boolean DEFAULT false;
  ALTER TABLE "media" ADD COLUMN "poster_id" integer;
  ALTER TABLE "media" ADD COLUMN "approvals" jsonb;
  ALTER TABLE "media" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "media_localized" ADD COLUMN "transcript" varchar;
  ALTER TABLE "pages" ADD COLUMN "template" "enum_pages_template" DEFAULT 'standard';
  ALTER TABLE "pages" ADD COLUMN "approvals" jsonb;
  ALTER TABLE "pages" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "pages" ADD COLUMN "deleted_at" timestamp(3) with time zone;
  ALTER TABLE "_pages_v" ADD COLUMN "version_template" "enum__pages_v_version_template" DEFAULT 'standard';
  ALTER TABLE "_pages_v" ADD COLUMN "version_approvals" jsonb;
  ALTER TABLE "_pages_v" ADD COLUMN "version_updated_by_id" integer;
  ALTER TABLE "_pages_v" ADD COLUMN "version_deleted_at" timestamp(3) with time zone;
  ALTER TABLE "posts" ADD COLUMN "category_id" integer;
  ALTER TABLE "posts" ADD COLUMN "approvals" jsonb;
  ALTER TABLE "posts" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "posts" ADD COLUMN "deleted_at" timestamp(3) with time zone;
  ALTER TABLE "_posts_v" ADD COLUMN "version_category_id" integer;
  ALTER TABLE "_posts_v" ADD COLUMN "version_approvals" jsonb;
  ALTER TABLE "_posts_v" ADD COLUMN "version_updated_by_id" integer;
  ALTER TABLE "_posts_v" ADD COLUMN "version_deleted_at" timestamp(3) with time zone;
  ALTER TABLE "redirects" ADD COLUMN "source" "enum_redirects_source" DEFAULT 'manual';
  ALTER TABLE "redirects" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "site_settings" ADD COLUMN "approvals" jsonb;
  ALTER TABLE "site_settings" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "site_settings" ADD COLUMN "_status" "enum_site_settings_status" DEFAULT 'draft';
  ALTER TABLE "navigation_items_children" ADD COLUMN "path" varchar;
  ALTER TABLE "navigation_items_children" ADD COLUMN "visible" boolean DEFAULT true;
  ALTER TABLE "navigation_items" ADD COLUMN "path" varchar;
  ALTER TABLE "navigation_items" ADD COLUMN "visible" boolean DEFAULT true;
  ALTER TABLE "navigation" ADD COLUMN "approvals" jsonb;
  ALTER TABLE "navigation" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "navigation" ADD COLUMN "_status" "enum_navigation_status" DEFAULT 'draft';
  ALTER TABLE "navigation_rels" ADD COLUMN "categories_id" integer;
  ALTER TABLE "footer_columns_links" ADD COLUMN "path" varchar;
  ALTER TABLE "footer_columns_links" ADD COLUMN "visible" boolean DEFAULT true;
  ALTER TABLE "footer" ADD COLUMN "approvals" jsonb;
  ALTER TABLE "footer" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "footer" ADD COLUMN "_status" "enum_footer_status" DEFAULT 'draft';
  ALTER TABLE "footer_rels" ADD COLUMN "categories_id" integer;
  ALTER TABLE "projects" ADD COLUMN "category_id" integer;
  ALTER TABLE "projects" ADD COLUMN "cover_id" integer;
  ALTER TABLE "projects" ADD COLUMN "logo_id" integer;
  ALTER TABLE "projects" ADD COLUMN "logo_artwork_key" varchar;
  ALTER TABLE "projects" ADD COLUMN "display_date" timestamp(3) with time zone;
  ALTER TABLE "projects" ADD COLUMN "approvals" jsonb;
  ALTER TABLE "projects" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "projects" ADD COLUMN "deleted_at" timestamp(3) with time zone;
  ALTER TABLE "projects_localized" ADD COLUMN "client" varchar;
  ALTER TABLE "projects_localized" ADD COLUMN "period" varchar;
  ALTER TABLE "projects_rels" ADD COLUMN "pages_id" integer;
  ALTER TABLE "projects_rels" ADD COLUMN "posts_id" integer;
  ALTER TABLE "projects_rels" ADD COLUMN "projects_id" integer;
  ALTER TABLE "projects_rels" ADD COLUMN "categories_id" integer;
  ALTER TABLE "_projects_v" ADD COLUMN "version_category_id" integer;
  ALTER TABLE "_projects_v" ADD COLUMN "version_cover_id" integer;
  ALTER TABLE "_projects_v" ADD COLUMN "version_logo_id" integer;
  ALTER TABLE "_projects_v" ADD COLUMN "version_logo_artwork_key" varchar;
  ALTER TABLE "_projects_v" ADD COLUMN "version_display_date" timestamp(3) with time zone;
  ALTER TABLE "_projects_v" ADD COLUMN "version_approvals" jsonb;
  ALTER TABLE "_projects_v" ADD COLUMN "version_updated_by_id" integer;
  ALTER TABLE "_projects_v" ADD COLUMN "version_deleted_at" timestamp(3) with time zone;
  ALTER TABLE "_projects_v_localized" ADD COLUMN "version_client" varchar;
  ALTER TABLE "_projects_v_localized" ADD COLUMN "version_period" varchar;
  ALTER TABLE "_projects_v_rels" ADD COLUMN "pages_id" integer;
  ALTER TABLE "_projects_v_rels" ADD COLUMN "posts_id" integer;
  ALTER TABLE "_projects_v_rels" ADD COLUMN "projects_id" integer;
  ALTER TABLE "_projects_v_rels" ADD COLUMN "categories_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "categories_id" integer;
  ALTER TABLE "categories_languages" ADD CONSTRAINT "categories_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "categories" ADD CONSTRAINT "categories_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "categories" ADD CONSTRAINT "categories_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "categories_localized" ADD CONSTRAINT "categories_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "media_languages" ADD CONSTRAINT "media_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_hero" ADD CONSTRAINT "pages_blocks_hero_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_hero" ADD CONSTRAINT "pages_blocks_hero_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_hero_localized" ADD CONSTRAINT "pages_blocks_hero_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_hero"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_card_grid_items" ADD CONSTRAINT "pages_blocks_card_grid_items_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_card_grid_items" ADD CONSTRAINT "pages_blocks_card_grid_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_card_grid"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_card_grid_items_localized" ADD CONSTRAINT "pages_blocks_card_grid_items_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_card_grid_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_card_grid" ADD CONSTRAINT "pages_blocks_card_grid_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_card_grid_localized" ADD CONSTRAINT "pages_blocks_card_grid_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_card_grid"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_text_text_parts" ADD CONSTRAINT "pages_blocks_media_text_text_parts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_text_text_parts_localized" ADD CONSTRAINT "pages_blocks_media_text_text_parts_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_media_text_text_parts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_text_images" ADD CONSTRAINT "pages_blocks_media_text_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_text_images" ADD CONSTRAINT "pages_blocks_media_text_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_text_links" ADD CONSTRAINT "pages_blocks_media_text_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_text" ADD CONSTRAINT "pages_blocks_media_text_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_text_localized" ADD CONSTRAINT "pages_blocks_media_text_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_content_list_items" ADD CONSTRAINT "pages_blocks_content_list_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_content_list"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_content_list_items_localized" ADD CONSTRAINT "pages_blocks_content_list_items_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_content_list_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_content_list" ADD CONSTRAINT "pages_blocks_content_list_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_content_list_localized" ADD CONSTRAINT "pages_blocks_content_list_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_content_list"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_product_cards_items" ADD CONSTRAINT "pages_blocks_product_cards_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_product_cards"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_product_cards_items_localized" ADD CONSTRAINT "pages_blocks_product_cards_items_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_product_cards_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_product_cards" ADD CONSTRAINT "pages_blocks_product_cards_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_product_cards_localized" ADD CONSTRAINT "pages_blocks_product_cards_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_product_cards"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_logo_strip_items" ADD CONSTRAINT "pages_blocks_logo_strip_items_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_logo_strip_items" ADD CONSTRAINT "pages_blocks_logo_strip_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_logo_strip"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_logo_strip" ADD CONSTRAINT "pages_blocks_logo_strip_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_logo_strip_localized" ADD CONSTRAINT "pages_blocks_logo_strip_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_logo_strip"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_timeline_entries" ADD CONSTRAINT "pages_blocks_timeline_entries_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_timeline"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_timeline_entries_localized" ADD CONSTRAINT "pages_blocks_timeline_entries_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_timeline_entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_timeline" ADD CONSTRAINT "pages_blocks_timeline_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_timeline_localized" ADD CONSTRAINT "pages_blocks_timeline_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_timeline"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_feature_groups_groups_items" ADD CONSTRAINT "pages_blocks_feature_groups_groups_items_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_feature_groups_groups_items" ADD CONSTRAINT "pages_blocks_feature_groups_groups_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_feature_groups_groups"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_feature_groups_groups_items_localized" ADD CONSTRAINT "pages_blocks_feature_groups_groups_items_localized_parent_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_feature_groups_groups_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_feature_groups_groups" ADD CONSTRAINT "pages_blocks_feature_groups_groups_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_feature_groups_groups" ADD CONSTRAINT "pages_blocks_feature_groups_groups_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_feature_groups"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_feature_groups_groups_localized" ADD CONSTRAINT "pages_blocks_feature_groups_groups_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_feature_groups_groups"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_feature_groups" ADD CONSTRAINT "pages_blocks_feature_groups_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_grid_images" ADD CONSTRAINT "pages_blocks_media_grid_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_grid_images" ADD CONSTRAINT "pages_blocks_media_grid_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_media_grid"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_media_grid" ADD CONSTRAINT "pages_blocks_media_grid_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_video_text_parts" ADD CONSTRAINT "pages_blocks_video_text_parts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_video_text_parts_localized" ADD CONSTRAINT "pages_blocks_video_text_parts_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_video_text_parts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_video_images" ADD CONSTRAINT "pages_blocks_video_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_video_images" ADD CONSTRAINT "pages_blocks_video_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_video" ADD CONSTRAINT "pages_blocks_video_video_id_media_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_video" ADD CONSTRAINT "pages_blocks_video_poster_id_media_id_fk" FOREIGN KEY ("poster_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_video" ADD CONSTRAINT "pages_blocks_video_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_blocks_video_localized" ADD CONSTRAINT "pages_blocks_video_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_languages" ADD CONSTRAINT "pages_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_numbers" ADD CONSTRAINT "pages_numbers_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_rels" ADD CONSTRAINT "pages_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_rels" ADD CONSTRAINT "pages_rels_pages_fk" FOREIGN KEY ("pages_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_rels" ADD CONSTRAINT "pages_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_rels" ADD CONSTRAINT "pages_rels_projects_fk" FOREIGN KEY ("projects_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_rels" ADD CONSTRAINT "pages_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_hero" ADD CONSTRAINT "_pages_v_blocks_hero_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_hero" ADD CONSTRAINT "_pages_v_blocks_hero_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_hero_localized" ADD CONSTRAINT "_pages_v_blocks_hero_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_hero"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_card_grid_items" ADD CONSTRAINT "_pages_v_blocks_card_grid_items_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_card_grid_items" ADD CONSTRAINT "_pages_v_blocks_card_grid_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_card_grid"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_card_grid_items_localized" ADD CONSTRAINT "_pages_v_blocks_card_grid_items_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_card_grid_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_card_grid" ADD CONSTRAINT "_pages_v_blocks_card_grid_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_card_grid_localized" ADD CONSTRAINT "_pages_v_blocks_card_grid_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_card_grid"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_text_text_parts" ADD CONSTRAINT "_pages_v_blocks_media_text_text_parts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_text_text_parts_localized" ADD CONSTRAINT "_pages_v_blocks_media_text_text_parts_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_media_text_text_parts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_text_images" ADD CONSTRAINT "_pages_v_blocks_media_text_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_text_images" ADD CONSTRAINT "_pages_v_blocks_media_text_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_text_links" ADD CONSTRAINT "_pages_v_blocks_media_text_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_text" ADD CONSTRAINT "_pages_v_blocks_media_text_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_text_localized" ADD CONSTRAINT "_pages_v_blocks_media_text_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_content_list_items" ADD CONSTRAINT "_pages_v_blocks_content_list_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_content_list"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_content_list_items_localized" ADD CONSTRAINT "_pages_v_blocks_content_list_items_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_content_list_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_content_list" ADD CONSTRAINT "_pages_v_blocks_content_list_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_content_list_localized" ADD CONSTRAINT "_pages_v_blocks_content_list_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_content_list"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_product_cards_items" ADD CONSTRAINT "_pages_v_blocks_product_cards_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_product_cards"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_product_cards_items_localized" ADD CONSTRAINT "_pages_v_blocks_product_cards_items_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_product_cards_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_product_cards" ADD CONSTRAINT "_pages_v_blocks_product_cards_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_product_cards_localized" ADD CONSTRAINT "_pages_v_blocks_product_cards_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_product_cards"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_logo_strip_items" ADD CONSTRAINT "_pages_v_blocks_logo_strip_items_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_logo_strip_items" ADD CONSTRAINT "_pages_v_blocks_logo_strip_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_logo_strip"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_logo_strip" ADD CONSTRAINT "_pages_v_blocks_logo_strip_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_logo_strip_localized" ADD CONSTRAINT "_pages_v_blocks_logo_strip_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_logo_strip"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_timeline_entries" ADD CONSTRAINT "_pages_v_blocks_timeline_entries_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_timeline"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_timeline_entries_localized" ADD CONSTRAINT "_pages_v_blocks_timeline_entries_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_timeline_entries"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_timeline" ADD CONSTRAINT "_pages_v_blocks_timeline_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_timeline_localized" ADD CONSTRAINT "_pages_v_blocks_timeline_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_timeline"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_feature_groups_groups_items" ADD CONSTRAINT "_pages_v_blocks_feature_groups_groups_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_feature_groups_groups"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_feature_groups_groups_items" ADD CONSTRAINT "_pages_v_blocks_feature_groups_groups_items_image_i_c2ddbe5d_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_feature_groups_groups_items_localized" ADD CONSTRAINT "_pages_v_blocks_feature_groups_groups_items_localized_par_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_feature_groups_groups_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_feature_groups_groups" ADD CONSTRAINT "_pages_v_blocks_feature_groups_groups_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_feature_groups"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_feature_groups_groups" ADD CONSTRAINT "_pages_v_blocks_feature_groups_groups_category_id_c_e5297a7d_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_feature_groups_groups_localized" ADD CONSTRAINT "_pages_v_blocks_feature_groups_groups_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_feature_groups_groups"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_feature_groups" ADD CONSTRAINT "_pages_v_blocks_feature_groups_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_grid_images" ADD CONSTRAINT "_pages_v_blocks_media_grid_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_grid_images" ADD CONSTRAINT "_pages_v_blocks_media_grid_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_media_grid"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_media_grid" ADD CONSTRAINT "_pages_v_blocks_media_grid_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_video_text_parts" ADD CONSTRAINT "_pages_v_blocks_video_text_parts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_video_text_parts_localized" ADD CONSTRAINT "_pages_v_blocks_video_text_parts_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_video_text_parts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_video_images" ADD CONSTRAINT "_pages_v_blocks_video_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_video_images" ADD CONSTRAINT "_pages_v_blocks_video_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_video" ADD CONSTRAINT "_pages_v_blocks_video_video_id_media_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_video" ADD CONSTRAINT "_pages_v_blocks_video_poster_id_media_id_fk" FOREIGN KEY ("poster_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_video" ADD CONSTRAINT "_pages_v_blocks_video_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_video_localized" ADD CONSTRAINT "_pages_v_blocks_video_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_version_languages" ADD CONSTRAINT "_pages_v_version_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_numbers" ADD CONSTRAINT "_pages_v_numbers_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_rels" ADD CONSTRAINT "_pages_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_rels" ADD CONSTRAINT "_pages_v_rels_pages_fk" FOREIGN KEY ("pages_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_rels" ADD CONSTRAINT "_pages_v_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_rels" ADD CONSTRAINT "_pages_v_rels_projects_fk" FOREIGN KEY ("projects_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_rels" ADD CONSTRAINT "_pages_v_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_resources" ADD CONSTRAINT "posts_resources_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_resources_localized" ADD CONSTRAINT "posts_resources_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts_resources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_languages" ADD CONSTRAINT "posts_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_posts_v_version_resources" ADD CONSTRAINT "_posts_v_version_resources_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_posts_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_posts_v_version_resources_localized" ADD CONSTRAINT "_posts_v_version_resources_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_posts_v_version_resources"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_posts_v_version_languages" ADD CONSTRAINT "_posts_v_version_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_posts_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_redirects_v" ADD CONSTRAINT "_redirects_v_parent_id_redirects_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."redirects"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_redirects_v" ADD CONSTRAINT "_redirects_v_version_site_id_sites_id_fk" FOREIGN KEY ("version_site_id") REFERENCES "public"."sites"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_redirects_v" ADD CONSTRAINT "_redirects_v_version_updated_by_id_users_id_fk" FOREIGN KEY ("version_updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "site_settings_contacts" ADD CONSTRAINT "site_settings_contacts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."site_settings"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "site_settings_contacts_localized" ADD CONSTRAINT "site_settings_contacts_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."site_settings_contacts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "site_settings_languages" ADD CONSTRAINT "site_settings_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."site_settings"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_site_settings_v_version_social" ADD CONSTRAINT "_site_settings_v_version_social_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_site_settings_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_site_settings_v_version_contacts" ADD CONSTRAINT "_site_settings_v_version_contacts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_site_settings_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_site_settings_v_version_contacts_localized" ADD CONSTRAINT "_site_settings_v_version_contacts_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_site_settings_v_version_contacts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_site_settings_v_version_languages" ADD CONSTRAINT "_site_settings_v_version_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_site_settings_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_site_settings_v" ADD CONSTRAINT "_site_settings_v_parent_id_site_settings_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."site_settings"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_site_settings_v" ADD CONSTRAINT "_site_settings_v_version_site_id_sites_id_fk" FOREIGN KEY ("version_site_id") REFERENCES "public"."sites"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_site_settings_v" ADD CONSTRAINT "_site_settings_v_version_default_og_image_id_media_id_fk" FOREIGN KEY ("version_default_og_image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_site_settings_v" ADD CONSTRAINT "_site_settings_v_version_updated_by_id_users_id_fk" FOREIGN KEY ("version_updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_site_settings_v_localized" ADD CONSTRAINT "_site_settings_v_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_site_settings_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "navigation_languages" ADD CONSTRAINT "navigation_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."navigation"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v_version_items_children" ADD CONSTRAINT "_navigation_v_version_items_children_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_navigation_v_version_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v_version_items_children_localized" ADD CONSTRAINT "_navigation_v_version_items_children_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_navigation_v_version_items_children"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v_version_items" ADD CONSTRAINT "_navigation_v_version_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_navigation_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v_version_items_localized" ADD CONSTRAINT "_navigation_v_version_items_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_navigation_v_version_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v_version_languages" ADD CONSTRAINT "_navigation_v_version_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_navigation_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v" ADD CONSTRAINT "_navigation_v_parent_id_navigation_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."navigation"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_navigation_v" ADD CONSTRAINT "_navigation_v_version_site_id_sites_id_fk" FOREIGN KEY ("version_site_id") REFERENCES "public"."sites"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_navigation_v" ADD CONSTRAINT "_navigation_v_version_updated_by_id_users_id_fk" FOREIGN KEY ("version_updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_navigation_v_rels" ADD CONSTRAINT "_navigation_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_navigation_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v_rels" ADD CONSTRAINT "_navigation_v_rels_pages_fk" FOREIGN KEY ("pages_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v_rels" ADD CONSTRAINT "_navigation_v_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v_rels" ADD CONSTRAINT "_navigation_v_rels_projects_fk" FOREIGN KEY ("projects_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_navigation_v_rels" ADD CONSTRAINT "_navigation_v_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "footer_languages" ADD CONSTRAINT "footer_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."footer"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_version_columns_links" ADD CONSTRAINT "_footer_v_version_columns_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_footer_v_version_columns"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_version_columns_links_localized" ADD CONSTRAINT "_footer_v_version_columns_links_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_footer_v_version_columns_links"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_version_columns" ADD CONSTRAINT "_footer_v_version_columns_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_footer_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_version_columns_localized" ADD CONSTRAINT "_footer_v_version_columns_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_footer_v_version_columns"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_version_languages" ADD CONSTRAINT "_footer_v_version_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_footer_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v" ADD CONSTRAINT "_footer_v_parent_id_footer_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."footer"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_footer_v" ADD CONSTRAINT "_footer_v_version_site_id_sites_id_fk" FOREIGN KEY ("version_site_id") REFERENCES "public"."sites"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_footer_v" ADD CONSTRAINT "_footer_v_version_updated_by_id_users_id_fk" FOREIGN KEY ("version_updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_footer_v_localized" ADD CONSTRAINT "_footer_v_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_footer_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_rels" ADD CONSTRAINT "_footer_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_footer_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_rels" ADD CONSTRAINT "_footer_v_rels_pages_fk" FOREIGN KEY ("pages_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_rels" ADD CONSTRAINT "_footer_v_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_rels" ADD CONSTRAINT "_footer_v_rels_projects_fk" FOREIGN KEY ("projects_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_footer_v_rels" ADD CONSTRAINT "_footer_v_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_links" ADD CONSTRAINT "projects_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_text_text_parts" ADD CONSTRAINT "projects_blocks_media_text_text_parts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_text_text_parts_localized" ADD CONSTRAINT "projects_blocks_media_text_text_parts_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_media_text_text_parts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_text_images" ADD CONSTRAINT "projects_blocks_media_text_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_text_images" ADD CONSTRAINT "projects_blocks_media_text_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_text_links" ADD CONSTRAINT "projects_blocks_media_text_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_text" ADD CONSTRAINT "projects_blocks_media_text_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_text_localized" ADD CONSTRAINT "projects_blocks_media_text_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_grid_images" ADD CONSTRAINT "projects_blocks_media_grid_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_grid_images" ADD CONSTRAINT "projects_blocks_media_grid_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_media_grid"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_media_grid" ADD CONSTRAINT "projects_blocks_media_grid_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_video_text_parts" ADD CONSTRAINT "projects_blocks_video_text_parts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_video_text_parts_localized" ADD CONSTRAINT "projects_blocks_video_text_parts_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_video_text_parts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_video_images" ADD CONSTRAINT "projects_blocks_video_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "projects_blocks_video_images" ADD CONSTRAINT "projects_blocks_video_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_video" ADD CONSTRAINT "projects_blocks_video_video_id_media_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "projects_blocks_video" ADD CONSTRAINT "projects_blocks_video_poster_id_media_id_fk" FOREIGN KEY ("poster_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "projects_blocks_video" ADD CONSTRAINT "projects_blocks_video_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_blocks_video_localized" ADD CONSTRAINT "projects_blocks_video_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."projects_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_languages" ADD CONSTRAINT "projects_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_version_links" ADD CONSTRAINT "_projects_v_version_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_text_text_parts" ADD CONSTRAINT "_projects_v_blocks_media_text_text_parts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_text_text_parts_localized" ADD CONSTRAINT "_projects_v_blocks_media_text_text_parts_localized_parent_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_media_text_text_parts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_text_images" ADD CONSTRAINT "_projects_v_blocks_media_text_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_text_images" ADD CONSTRAINT "_projects_v_blocks_media_text_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_text_links" ADD CONSTRAINT "_projects_v_blocks_media_text_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_text" ADD CONSTRAINT "_projects_v_blocks_media_text_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_text_localized" ADD CONSTRAINT "_projects_v_blocks_media_text_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_media_text"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_grid_images" ADD CONSTRAINT "_projects_v_blocks_media_grid_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_grid_images" ADD CONSTRAINT "_projects_v_blocks_media_grid_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_media_grid"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_media_grid" ADD CONSTRAINT "_projects_v_blocks_media_grid_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_video_text_parts" ADD CONSTRAINT "_projects_v_blocks_video_text_parts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_video_text_parts_localized" ADD CONSTRAINT "_projects_v_blocks_video_text_parts_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_video_text_parts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_video_images" ADD CONSTRAINT "_projects_v_blocks_video_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_video_images" ADD CONSTRAINT "_projects_v_blocks_video_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_video" ADD CONSTRAINT "_projects_v_blocks_video_video_id_media_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_video" ADD CONSTRAINT "_projects_v_blocks_video_poster_id_media_id_fk" FOREIGN KEY ("poster_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_video" ADD CONSTRAINT "_projects_v_blocks_video_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_blocks_video_localized" ADD CONSTRAINT "_projects_v_blocks_video_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_projects_v_blocks_video"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_version_languages" ADD CONSTRAINT "_projects_v_version_languages_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_projects_v"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "categories_languages_order_idx" ON "categories_languages" USING btree ("order");
  CREATE INDEX "categories_languages_parent_idx" ON "categories_languages" USING btree ("parent_id");
  CREATE INDEX "categories_site_idx" ON "categories" USING btree ("site_id");
  CREATE INDEX "categories_updated_by_idx" ON "categories" USING btree ("updated_by_id");
  CREATE INDEX "categories_updated_at_idx" ON "categories" USING btree ("updated_at");
  CREATE INDEX "categories_created_at_idx" ON "categories" USING btree ("created_at");
  CREATE INDEX "categories_slug_idx" ON "categories_localized" USING btree ("slug","_locale");
  CREATE UNIQUE INDEX "categories_localized_locale_parent_id_unique" ON "categories_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "categories_localized_parent_id_idx" ON "categories_localized" USING btree ("_parent_id");
  CREATE INDEX "media_languages_order_idx" ON "media_languages" USING btree ("order");
  CREATE INDEX "media_languages_parent_idx" ON "media_languages" USING btree ("parent_id");
  CREATE INDEX "pages_blocks_hero_order_idx" ON "pages_blocks_hero" USING btree ("_order");
  CREATE INDEX "pages_blocks_hero_parent_id_idx" ON "pages_blocks_hero" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_hero_path_idx" ON "pages_blocks_hero" USING btree ("_path");
  CREATE INDEX "pages_blocks_hero_image_idx" ON "pages_blocks_hero" USING btree ("image_id");
  CREATE UNIQUE INDEX "pages_blocks_hero_localized_locale_parent_id_unique" ON "pages_blocks_hero_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_hero_localized_parent_id_idx" ON "pages_blocks_hero_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_card_grid_items_order_idx" ON "pages_blocks_card_grid_items" USING btree ("_order");
  CREATE INDEX "pages_blocks_card_grid_items_parent_id_idx" ON "pages_blocks_card_grid_items" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_card_grid_items_image_idx" ON "pages_blocks_card_grid_items" USING btree ("image_id");
  CREATE UNIQUE INDEX "pages_blocks_card_grid_items_localized_locale_parent_id_uniq" ON "pages_blocks_card_grid_items_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_card_grid_items_localized_parent_id_idx" ON "pages_blocks_card_grid_items_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_card_grid_order_idx" ON "pages_blocks_card_grid" USING btree ("_order");
  CREATE INDEX "pages_blocks_card_grid_parent_id_idx" ON "pages_blocks_card_grid" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_card_grid_path_idx" ON "pages_blocks_card_grid" USING btree ("_path");
  CREATE UNIQUE INDEX "pages_blocks_card_grid_localized_locale_parent_id_unique" ON "pages_blocks_card_grid_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_card_grid_localized_parent_id_idx" ON "pages_blocks_card_grid_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_media_text_text_parts_order_idx" ON "pages_blocks_media_text_text_parts" USING btree ("_order");
  CREATE INDEX "pages_blocks_media_text_text_parts_parent_id_idx" ON "pages_blocks_media_text_text_parts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "pages_blocks_media_text_text_parts_localized_locale_parent_i" ON "pages_blocks_media_text_text_parts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_media_text_text_parts_localized_parent_id_idx" ON "pages_blocks_media_text_text_parts_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_media_text_images_order_idx" ON "pages_blocks_media_text_images" USING btree ("_order");
  CREATE INDEX "pages_blocks_media_text_images_parent_id_idx" ON "pages_blocks_media_text_images" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_media_text_images_image_idx" ON "pages_blocks_media_text_images" USING btree ("image_id");
  CREATE INDEX "pages_blocks_media_text_links_order_idx" ON "pages_blocks_media_text_links" USING btree ("_order");
  CREATE INDEX "pages_blocks_media_text_links_parent_id_idx" ON "pages_blocks_media_text_links" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_media_text_order_idx" ON "pages_blocks_media_text" USING btree ("_order");
  CREATE INDEX "pages_blocks_media_text_parent_id_idx" ON "pages_blocks_media_text" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_media_text_path_idx" ON "pages_blocks_media_text" USING btree ("_path");
  CREATE UNIQUE INDEX "pages_blocks_media_text_localized_locale_parent_id_unique" ON "pages_blocks_media_text_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_media_text_localized_parent_id_idx" ON "pages_blocks_media_text_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_content_list_items_order_idx" ON "pages_blocks_content_list_items" USING btree ("_order");
  CREATE INDEX "pages_blocks_content_list_items_parent_id_idx" ON "pages_blocks_content_list_items" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "pages_blocks_content_list_items_localized_locale_parent_id_u" ON "pages_blocks_content_list_items_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_content_list_items_localized_parent_id_idx" ON "pages_blocks_content_list_items_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_content_list_order_idx" ON "pages_blocks_content_list" USING btree ("_order");
  CREATE INDEX "pages_blocks_content_list_parent_id_idx" ON "pages_blocks_content_list" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_content_list_path_idx" ON "pages_blocks_content_list" USING btree ("_path");
  CREATE UNIQUE INDEX "pages_blocks_content_list_localized_locale_parent_id_unique" ON "pages_blocks_content_list_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_content_list_localized_parent_id_idx" ON "pages_blocks_content_list_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_product_cards_items_order_idx" ON "pages_blocks_product_cards_items" USING btree ("_order");
  CREATE INDEX "pages_blocks_product_cards_items_parent_id_idx" ON "pages_blocks_product_cards_items" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "pages_blocks_product_cards_items_localized_locale_parent_id_" ON "pages_blocks_product_cards_items_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_product_cards_items_localized_parent_id_idx" ON "pages_blocks_product_cards_items_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_product_cards_order_idx" ON "pages_blocks_product_cards" USING btree ("_order");
  CREATE INDEX "pages_blocks_product_cards_parent_id_idx" ON "pages_blocks_product_cards" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_product_cards_path_idx" ON "pages_blocks_product_cards" USING btree ("_path");
  CREATE UNIQUE INDEX "pages_blocks_product_cards_localized_locale_parent_id_unique" ON "pages_blocks_product_cards_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_product_cards_localized_parent_id_idx" ON "pages_blocks_product_cards_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_logo_strip_items_order_idx" ON "pages_blocks_logo_strip_items" USING btree ("_order");
  CREATE INDEX "pages_blocks_logo_strip_items_parent_id_idx" ON "pages_blocks_logo_strip_items" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_logo_strip_items_image_idx" ON "pages_blocks_logo_strip_items" USING btree ("image_id");
  CREATE INDEX "pages_blocks_logo_strip_order_idx" ON "pages_blocks_logo_strip" USING btree ("_order");
  CREATE INDEX "pages_blocks_logo_strip_parent_id_idx" ON "pages_blocks_logo_strip" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_logo_strip_path_idx" ON "pages_blocks_logo_strip" USING btree ("_path");
  CREATE UNIQUE INDEX "pages_blocks_logo_strip_localized_locale_parent_id_unique" ON "pages_blocks_logo_strip_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_logo_strip_localized_parent_id_idx" ON "pages_blocks_logo_strip_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_timeline_entries_order_idx" ON "pages_blocks_timeline_entries" USING btree ("_order");
  CREATE INDEX "pages_blocks_timeline_entries_parent_id_idx" ON "pages_blocks_timeline_entries" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "pages_blocks_timeline_entries_localized_locale_parent_id_uni" ON "pages_blocks_timeline_entries_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_timeline_entries_localized_parent_id_idx" ON "pages_blocks_timeline_entries_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_timeline_order_idx" ON "pages_blocks_timeline" USING btree ("_order");
  CREATE INDEX "pages_blocks_timeline_parent_id_idx" ON "pages_blocks_timeline" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_timeline_path_idx" ON "pages_blocks_timeline" USING btree ("_path");
  CREATE UNIQUE INDEX "pages_blocks_timeline_localized_locale_parent_id_unique" ON "pages_blocks_timeline_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_timeline_localized_parent_id_idx" ON "pages_blocks_timeline_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_feature_groups_groups_items_order_idx" ON "pages_blocks_feature_groups_groups_items" USING btree ("_order");
  CREATE INDEX "pages_blocks_feature_groups_groups_items_parent_id_idx" ON "pages_blocks_feature_groups_groups_items" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_feature_groups_groups_items_image_idx" ON "pages_blocks_feature_groups_groups_items" USING btree ("image_id");
  CREATE UNIQUE INDEX "pages_blocks_feature_groups_groups_items_localized_locale_pa" ON "pages_blocks_feature_groups_groups_items_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_feature_groups_groups_items_localized_paren_idx" ON "pages_blocks_feature_groups_groups_items_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_feature_groups_groups_order_idx" ON "pages_blocks_feature_groups_groups" USING btree ("_order");
  CREATE INDEX "pages_blocks_feature_groups_groups_parent_id_idx" ON "pages_blocks_feature_groups_groups" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_feature_groups_groups_category_idx" ON "pages_blocks_feature_groups_groups" USING btree ("category_id");
  CREATE UNIQUE INDEX "pages_blocks_feature_groups_groups_localized_locale_parent_i" ON "pages_blocks_feature_groups_groups_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_feature_groups_groups_localized_parent_id_idx" ON "pages_blocks_feature_groups_groups_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_feature_groups_order_idx" ON "pages_blocks_feature_groups" USING btree ("_order");
  CREATE INDEX "pages_blocks_feature_groups_parent_id_idx" ON "pages_blocks_feature_groups" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_feature_groups_path_idx" ON "pages_blocks_feature_groups" USING btree ("_path");
  CREATE INDEX "pages_blocks_media_grid_images_order_idx" ON "pages_blocks_media_grid_images" USING btree ("_order");
  CREATE INDEX "pages_blocks_media_grid_images_parent_id_idx" ON "pages_blocks_media_grid_images" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_media_grid_images_image_idx" ON "pages_blocks_media_grid_images" USING btree ("image_id");
  CREATE INDEX "pages_blocks_media_grid_order_idx" ON "pages_blocks_media_grid" USING btree ("_order");
  CREATE INDEX "pages_blocks_media_grid_parent_id_idx" ON "pages_blocks_media_grid" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_media_grid_path_idx" ON "pages_blocks_media_grid" USING btree ("_path");
  CREATE INDEX "pages_blocks_video_text_parts_order_idx" ON "pages_blocks_video_text_parts" USING btree ("_order");
  CREATE INDEX "pages_blocks_video_text_parts_parent_id_idx" ON "pages_blocks_video_text_parts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "pages_blocks_video_text_parts_localized_locale_parent_id_uni" ON "pages_blocks_video_text_parts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_video_text_parts_localized_parent_id_idx" ON "pages_blocks_video_text_parts_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_video_images_order_idx" ON "pages_blocks_video_images" USING btree ("_order");
  CREATE INDEX "pages_blocks_video_images_parent_id_idx" ON "pages_blocks_video_images" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_video_images_image_idx" ON "pages_blocks_video_images" USING btree ("image_id");
  CREATE INDEX "pages_blocks_video_order_idx" ON "pages_blocks_video" USING btree ("_order");
  CREATE INDEX "pages_blocks_video_parent_id_idx" ON "pages_blocks_video" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_video_path_idx" ON "pages_blocks_video" USING btree ("_path");
  CREATE INDEX "pages_blocks_video_video_idx" ON "pages_blocks_video" USING btree ("video_id");
  CREATE INDEX "pages_blocks_video_poster_idx" ON "pages_blocks_video" USING btree ("poster_id");
  CREATE UNIQUE INDEX "pages_blocks_video_localized_locale_parent_id_unique" ON "pages_blocks_video_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "pages_blocks_video_localized_parent_id_idx" ON "pages_blocks_video_localized" USING btree ("_parent_id");
  CREATE INDEX "pages_languages_order_idx" ON "pages_languages" USING btree ("order");
  CREATE INDEX "pages_languages_parent_idx" ON "pages_languages" USING btree ("parent_id");
  CREATE INDEX "pages_numbers_order_parent_idx" ON "pages_numbers" USING btree ("order","parent_id");
  CREATE INDEX "pages_rels_order_idx" ON "pages_rels" USING btree ("order");
  CREATE INDEX "pages_rels_parent_idx" ON "pages_rels" USING btree ("parent_id");
  CREATE INDEX "pages_rels_path_idx" ON "pages_rels" USING btree ("path");
  CREATE INDEX "pages_rels_pages_id_idx" ON "pages_rels" USING btree ("pages_id");
  CREATE INDEX "pages_rels_posts_id_idx" ON "pages_rels" USING btree ("posts_id");
  CREATE INDEX "pages_rels_projects_id_idx" ON "pages_rels" USING btree ("projects_id");
  CREATE INDEX "pages_rels_categories_id_idx" ON "pages_rels" USING btree ("categories_id");
  CREATE INDEX "_pages_v_blocks_hero_order_idx" ON "_pages_v_blocks_hero" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_hero_parent_id_idx" ON "_pages_v_blocks_hero" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_hero_path_idx" ON "_pages_v_blocks_hero" USING btree ("_path");
  CREATE INDEX "_pages_v_blocks_hero_image_idx" ON "_pages_v_blocks_hero" USING btree ("image_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_hero_localized_locale_parent_id_unique" ON "_pages_v_blocks_hero_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_hero_localized_parent_id_idx" ON "_pages_v_blocks_hero_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_card_grid_items_order_idx" ON "_pages_v_blocks_card_grid_items" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_card_grid_items_parent_id_idx" ON "_pages_v_blocks_card_grid_items" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_card_grid_items_image_idx" ON "_pages_v_blocks_card_grid_items" USING btree ("image_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_card_grid_items_localized_locale_parent_id_u" ON "_pages_v_blocks_card_grid_items_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_card_grid_items_localized_parent_id_idx" ON "_pages_v_blocks_card_grid_items_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_card_grid_order_idx" ON "_pages_v_blocks_card_grid" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_card_grid_parent_id_idx" ON "_pages_v_blocks_card_grid" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_card_grid_path_idx" ON "_pages_v_blocks_card_grid" USING btree ("_path");
  CREATE UNIQUE INDEX "_pages_v_blocks_card_grid_localized_locale_parent_id_unique" ON "_pages_v_blocks_card_grid_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_card_grid_localized_parent_id_idx" ON "_pages_v_blocks_card_grid_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_media_text_text_parts_order_idx" ON "_pages_v_blocks_media_text_text_parts" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_media_text_text_parts_parent_id_idx" ON "_pages_v_blocks_media_text_text_parts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_media_text_text_parts_localized_locale_paren" ON "_pages_v_blocks_media_text_text_parts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_media_text_text_parts_localized_parent_i_idx" ON "_pages_v_blocks_media_text_text_parts_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_media_text_images_order_idx" ON "_pages_v_blocks_media_text_images" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_media_text_images_parent_id_idx" ON "_pages_v_blocks_media_text_images" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_media_text_images_image_idx" ON "_pages_v_blocks_media_text_images" USING btree ("image_id");
  CREATE INDEX "_pages_v_blocks_media_text_links_order_idx" ON "_pages_v_blocks_media_text_links" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_media_text_links_parent_id_idx" ON "_pages_v_blocks_media_text_links" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_media_text_order_idx" ON "_pages_v_blocks_media_text" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_media_text_parent_id_idx" ON "_pages_v_blocks_media_text" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_media_text_path_idx" ON "_pages_v_blocks_media_text" USING btree ("_path");
  CREATE UNIQUE INDEX "_pages_v_blocks_media_text_localized_locale_parent_id_unique" ON "_pages_v_blocks_media_text_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_media_text_localized_parent_id_idx" ON "_pages_v_blocks_media_text_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_content_list_items_order_idx" ON "_pages_v_blocks_content_list_items" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_content_list_items_parent_id_idx" ON "_pages_v_blocks_content_list_items" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_content_list_items_localized_locale_parent_i" ON "_pages_v_blocks_content_list_items_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_content_list_items_localized_parent_id_idx" ON "_pages_v_blocks_content_list_items_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_content_list_order_idx" ON "_pages_v_blocks_content_list" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_content_list_parent_id_idx" ON "_pages_v_blocks_content_list" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_content_list_path_idx" ON "_pages_v_blocks_content_list" USING btree ("_path");
  CREATE UNIQUE INDEX "_pages_v_blocks_content_list_localized_locale_parent_id_uniq" ON "_pages_v_blocks_content_list_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_content_list_localized_parent_id_idx" ON "_pages_v_blocks_content_list_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_product_cards_items_order_idx" ON "_pages_v_blocks_product_cards_items" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_product_cards_items_parent_id_idx" ON "_pages_v_blocks_product_cards_items" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_product_cards_items_localized_locale_parent_" ON "_pages_v_blocks_product_cards_items_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_product_cards_items_localized_parent_id_idx" ON "_pages_v_blocks_product_cards_items_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_product_cards_order_idx" ON "_pages_v_blocks_product_cards" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_product_cards_parent_id_idx" ON "_pages_v_blocks_product_cards" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_product_cards_path_idx" ON "_pages_v_blocks_product_cards" USING btree ("_path");
  CREATE UNIQUE INDEX "_pages_v_blocks_product_cards_localized_locale_parent_id_uni" ON "_pages_v_blocks_product_cards_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_product_cards_localized_parent_id_idx" ON "_pages_v_blocks_product_cards_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_logo_strip_items_order_idx" ON "_pages_v_blocks_logo_strip_items" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_logo_strip_items_parent_id_idx" ON "_pages_v_blocks_logo_strip_items" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_logo_strip_items_image_idx" ON "_pages_v_blocks_logo_strip_items" USING btree ("image_id");
  CREATE INDEX "_pages_v_blocks_logo_strip_order_idx" ON "_pages_v_blocks_logo_strip" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_logo_strip_parent_id_idx" ON "_pages_v_blocks_logo_strip" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_logo_strip_path_idx" ON "_pages_v_blocks_logo_strip" USING btree ("_path");
  CREATE UNIQUE INDEX "_pages_v_blocks_logo_strip_localized_locale_parent_id_unique" ON "_pages_v_blocks_logo_strip_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_logo_strip_localized_parent_id_idx" ON "_pages_v_blocks_logo_strip_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_timeline_entries_order_idx" ON "_pages_v_blocks_timeline_entries" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_timeline_entries_parent_id_idx" ON "_pages_v_blocks_timeline_entries" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_timeline_entries_localized_locale_parent_id_" ON "_pages_v_blocks_timeline_entries_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_timeline_entries_localized_parent_id_idx" ON "_pages_v_blocks_timeline_entries_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_timeline_order_idx" ON "_pages_v_blocks_timeline" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_timeline_parent_id_idx" ON "_pages_v_blocks_timeline" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_timeline_path_idx" ON "_pages_v_blocks_timeline" USING btree ("_path");
  CREATE UNIQUE INDEX "_pages_v_blocks_timeline_localized_locale_parent_id_unique" ON "_pages_v_blocks_timeline_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_timeline_localized_parent_id_idx" ON "_pages_v_blocks_timeline_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_feature_groups_groups_items_order_idx" ON "_pages_v_blocks_feature_groups_groups_items" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_feature_groups_groups_items_parent_id_idx" ON "_pages_v_blocks_feature_groups_groups_items" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_feature_groups_groups_items_image_idx" ON "_pages_v_blocks_feature_groups_groups_items" USING btree ("image_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_feature_groups_groups_items_localized_locale" ON "_pages_v_blocks_feature_groups_groups_items_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_feature_groups_groups_items_localized_pa_idx" ON "_pages_v_blocks_feature_groups_groups_items_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_feature_groups_groups_order_idx" ON "_pages_v_blocks_feature_groups_groups" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_feature_groups_groups_parent_id_idx" ON "_pages_v_blocks_feature_groups_groups" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_feature_groups_groups_category_idx" ON "_pages_v_blocks_feature_groups_groups" USING btree ("category_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_feature_groups_groups_localized_locale_paren" ON "_pages_v_blocks_feature_groups_groups_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_feature_groups_groups_localized_parent_i_idx" ON "_pages_v_blocks_feature_groups_groups_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_feature_groups_order_idx" ON "_pages_v_blocks_feature_groups" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_feature_groups_parent_id_idx" ON "_pages_v_blocks_feature_groups" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_feature_groups_path_idx" ON "_pages_v_blocks_feature_groups" USING btree ("_path");
  CREATE INDEX "_pages_v_blocks_media_grid_images_order_idx" ON "_pages_v_blocks_media_grid_images" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_media_grid_images_parent_id_idx" ON "_pages_v_blocks_media_grid_images" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_media_grid_images_image_idx" ON "_pages_v_blocks_media_grid_images" USING btree ("image_id");
  CREATE INDEX "_pages_v_blocks_media_grid_order_idx" ON "_pages_v_blocks_media_grid" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_media_grid_parent_id_idx" ON "_pages_v_blocks_media_grid" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_media_grid_path_idx" ON "_pages_v_blocks_media_grid" USING btree ("_path");
  CREATE INDEX "_pages_v_blocks_video_text_parts_order_idx" ON "_pages_v_blocks_video_text_parts" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_video_text_parts_parent_id_idx" ON "_pages_v_blocks_video_text_parts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_video_text_parts_localized_locale_parent_id_" ON "_pages_v_blocks_video_text_parts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_video_text_parts_localized_parent_id_idx" ON "_pages_v_blocks_video_text_parts_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_video_images_order_idx" ON "_pages_v_blocks_video_images" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_video_images_parent_id_idx" ON "_pages_v_blocks_video_images" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_video_images_image_idx" ON "_pages_v_blocks_video_images" USING btree ("image_id");
  CREATE INDEX "_pages_v_blocks_video_order_idx" ON "_pages_v_blocks_video" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_video_parent_id_idx" ON "_pages_v_blocks_video" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_video_path_idx" ON "_pages_v_blocks_video" USING btree ("_path");
  CREATE INDEX "_pages_v_blocks_video_video_idx" ON "_pages_v_blocks_video" USING btree ("video_id");
  CREATE INDEX "_pages_v_blocks_video_poster_idx" ON "_pages_v_blocks_video" USING btree ("poster_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_video_localized_locale_parent_id_unique" ON "_pages_v_blocks_video_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_video_localized_parent_id_idx" ON "_pages_v_blocks_video_localized" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_version_languages_order_idx" ON "_pages_v_version_languages" USING btree ("order");
  CREATE INDEX "_pages_v_version_languages_parent_idx" ON "_pages_v_version_languages" USING btree ("parent_id");
  CREATE INDEX "_pages_v_numbers_order_parent_idx" ON "_pages_v_numbers" USING btree ("order","parent_id");
  CREATE INDEX "_pages_v_rels_order_idx" ON "_pages_v_rels" USING btree ("order");
  CREATE INDEX "_pages_v_rels_parent_idx" ON "_pages_v_rels" USING btree ("parent_id");
  CREATE INDEX "_pages_v_rels_path_idx" ON "_pages_v_rels" USING btree ("path");
  CREATE INDEX "_pages_v_rels_pages_id_idx" ON "_pages_v_rels" USING btree ("pages_id");
  CREATE INDEX "_pages_v_rels_posts_id_idx" ON "_pages_v_rels" USING btree ("posts_id");
  CREATE INDEX "_pages_v_rels_projects_id_idx" ON "_pages_v_rels" USING btree ("projects_id");
  CREATE INDEX "_pages_v_rels_categories_id_idx" ON "_pages_v_rels" USING btree ("categories_id");
  CREATE INDEX "posts_resources_order_idx" ON "posts_resources" USING btree ("_order");
  CREATE INDEX "posts_resources_parent_id_idx" ON "posts_resources" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "posts_resources_localized_locale_parent_id_unique" ON "posts_resources_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "posts_resources_localized_parent_id_idx" ON "posts_resources_localized" USING btree ("_parent_id");
  CREATE INDEX "posts_languages_order_idx" ON "posts_languages" USING btree ("order");
  CREATE INDEX "posts_languages_parent_idx" ON "posts_languages" USING btree ("parent_id");
  CREATE INDEX "_posts_v_version_resources_order_idx" ON "_posts_v_version_resources" USING btree ("_order");
  CREATE INDEX "_posts_v_version_resources_parent_id_idx" ON "_posts_v_version_resources" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_posts_v_version_resources_localized_locale_parent_id_unique" ON "_posts_v_version_resources_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_posts_v_version_resources_localized_parent_id_idx" ON "_posts_v_version_resources_localized" USING btree ("_parent_id");
  CREATE INDEX "_posts_v_version_languages_order_idx" ON "_posts_v_version_languages" USING btree ("order");
  CREATE INDEX "_posts_v_version_languages_parent_idx" ON "_posts_v_version_languages" USING btree ("parent_id");
  CREATE INDEX "_redirects_v_parent_idx" ON "_redirects_v" USING btree ("parent_id");
  CREATE INDEX "_redirects_v_version_version_site_idx" ON "_redirects_v" USING btree ("version_site_id");
  CREATE INDEX "_redirects_v_version_version_updated_by_idx" ON "_redirects_v" USING btree ("version_updated_by_id");
  CREATE INDEX "_redirects_v_version_version_from_idx" ON "_redirects_v" USING btree ("version_from");
  CREATE INDEX "_redirects_v_version_version_updated_at_idx" ON "_redirects_v" USING btree ("version_updated_at");
  CREATE INDEX "_redirects_v_version_version_created_at_idx" ON "_redirects_v" USING btree ("version_created_at");
  CREATE INDEX "_redirects_v_created_at_idx" ON "_redirects_v" USING btree ("created_at");
  CREATE INDEX "_redirects_v_updated_at_idx" ON "_redirects_v" USING btree ("updated_at");
  CREATE INDEX "version_site_version_from_idx" ON "_redirects_v" USING btree ("version_site_id","version_from");
  CREATE INDEX "site_settings_contacts_order_idx" ON "site_settings_contacts" USING btree ("_order");
  CREATE INDEX "site_settings_contacts_parent_id_idx" ON "site_settings_contacts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "site_settings_contacts_localized_locale_parent_id_unique" ON "site_settings_contacts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "site_settings_contacts_localized_parent_id_idx" ON "site_settings_contacts_localized" USING btree ("_parent_id");
  CREATE INDEX "site_settings_languages_order_idx" ON "site_settings_languages" USING btree ("order");
  CREATE INDEX "site_settings_languages_parent_idx" ON "site_settings_languages" USING btree ("parent_id");
  CREATE INDEX "_site_settings_v_version_social_order_idx" ON "_site_settings_v_version_social" USING btree ("_order");
  CREATE INDEX "_site_settings_v_version_social_parent_id_idx" ON "_site_settings_v_version_social" USING btree ("_parent_id");
  CREATE INDEX "_site_settings_v_version_contacts_order_idx" ON "_site_settings_v_version_contacts" USING btree ("_order");
  CREATE INDEX "_site_settings_v_version_contacts_parent_id_idx" ON "_site_settings_v_version_contacts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_site_settings_v_version_contacts_localized_locale_parent_id" ON "_site_settings_v_version_contacts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_site_settings_v_version_contacts_localized_parent_id_idx" ON "_site_settings_v_version_contacts_localized" USING btree ("_parent_id");
  CREATE INDEX "_site_settings_v_version_languages_order_idx" ON "_site_settings_v_version_languages" USING btree ("order");
  CREATE INDEX "_site_settings_v_version_languages_parent_idx" ON "_site_settings_v_version_languages" USING btree ("parent_id");
  CREATE INDEX "_site_settings_v_parent_idx" ON "_site_settings_v" USING btree ("parent_id");
  CREATE INDEX "_site_settings_v_version_version_site_idx" ON "_site_settings_v" USING btree ("version_site_id");
  CREATE INDEX "_site_settings_v_version_version_default_og_image_idx" ON "_site_settings_v" USING btree ("version_default_og_image_id");
  CREATE INDEX "_site_settings_v_version_version_updated_by_idx" ON "_site_settings_v" USING btree ("version_updated_by_id");
  CREATE INDEX "_site_settings_v_version_version_updated_at_idx" ON "_site_settings_v" USING btree ("version_updated_at");
  CREATE INDEX "_site_settings_v_version_version_created_at_idx" ON "_site_settings_v" USING btree ("version_created_at");
  CREATE INDEX "_site_settings_v_version_version__status_idx" ON "_site_settings_v" USING btree ("version__status");
  CREATE INDEX "_site_settings_v_created_at_idx" ON "_site_settings_v" USING btree ("created_at");
  CREATE INDEX "_site_settings_v_updated_at_idx" ON "_site_settings_v" USING btree ("updated_at");
  CREATE INDEX "_site_settings_v_snapshot_idx" ON "_site_settings_v" USING btree ("snapshot");
  CREATE INDEX "_site_settings_v_published_locale_idx" ON "_site_settings_v" USING btree ("published_locale");
  CREATE INDEX "_site_settings_v_latest_idx" ON "_site_settings_v" USING btree ("latest");
  CREATE UNIQUE INDEX "_site_settings_v_localized_locale_parent_id_unique" ON "_site_settings_v_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_site_settings_v_localized_parent_id_idx" ON "_site_settings_v_localized" USING btree ("_parent_id");
  CREATE INDEX "navigation_languages_order_idx" ON "navigation_languages" USING btree ("order");
  CREATE INDEX "navigation_languages_parent_idx" ON "navigation_languages" USING btree ("parent_id");
  CREATE INDEX "_navigation_v_version_items_children_order_idx" ON "_navigation_v_version_items_children" USING btree ("_order");
  CREATE INDEX "_navigation_v_version_items_children_parent_id_idx" ON "_navigation_v_version_items_children" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_navigation_v_version_items_children_localized_locale_parent" ON "_navigation_v_version_items_children_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_navigation_v_version_items_children_localized_parent_id_idx" ON "_navigation_v_version_items_children_localized" USING btree ("_parent_id");
  CREATE INDEX "_navigation_v_version_items_order_idx" ON "_navigation_v_version_items" USING btree ("_order");
  CREATE INDEX "_navigation_v_version_items_parent_id_idx" ON "_navigation_v_version_items" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_navigation_v_version_items_localized_locale_parent_id_uniqu" ON "_navigation_v_version_items_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_navigation_v_version_items_localized_parent_id_idx" ON "_navigation_v_version_items_localized" USING btree ("_parent_id");
  CREATE INDEX "_navigation_v_version_languages_order_idx" ON "_navigation_v_version_languages" USING btree ("order");
  CREATE INDEX "_navigation_v_version_languages_parent_idx" ON "_navigation_v_version_languages" USING btree ("parent_id");
  CREATE INDEX "_navigation_v_parent_idx" ON "_navigation_v" USING btree ("parent_id");
  CREATE INDEX "_navigation_v_version_version_site_idx" ON "_navigation_v" USING btree ("version_site_id");
  CREATE INDEX "_navigation_v_version_version_updated_by_idx" ON "_navigation_v" USING btree ("version_updated_by_id");
  CREATE INDEX "_navigation_v_version_version_updated_at_idx" ON "_navigation_v" USING btree ("version_updated_at");
  CREATE INDEX "_navigation_v_version_version_created_at_idx" ON "_navigation_v" USING btree ("version_created_at");
  CREATE INDEX "_navigation_v_version_version__status_idx" ON "_navigation_v" USING btree ("version__status");
  CREATE INDEX "_navigation_v_created_at_idx" ON "_navigation_v" USING btree ("created_at");
  CREATE INDEX "_navigation_v_updated_at_idx" ON "_navigation_v" USING btree ("updated_at");
  CREATE INDEX "_navigation_v_snapshot_idx" ON "_navigation_v" USING btree ("snapshot");
  CREATE INDEX "_navigation_v_published_locale_idx" ON "_navigation_v" USING btree ("published_locale");
  CREATE INDEX "_navigation_v_latest_idx" ON "_navigation_v" USING btree ("latest");
  CREATE INDEX "_navigation_v_rels_order_idx" ON "_navigation_v_rels" USING btree ("order");
  CREATE INDEX "_navigation_v_rels_parent_idx" ON "_navigation_v_rels" USING btree ("parent_id");
  CREATE INDEX "_navigation_v_rels_path_idx" ON "_navigation_v_rels" USING btree ("path");
  CREATE INDEX "_navigation_v_rels_pages_id_idx" ON "_navigation_v_rels" USING btree ("pages_id");
  CREATE INDEX "_navigation_v_rels_posts_id_idx" ON "_navigation_v_rels" USING btree ("posts_id");
  CREATE INDEX "_navigation_v_rels_projects_id_idx" ON "_navigation_v_rels" USING btree ("projects_id");
  CREATE INDEX "_navigation_v_rels_categories_id_idx" ON "_navigation_v_rels" USING btree ("categories_id");
  CREATE INDEX "footer_languages_order_idx" ON "footer_languages" USING btree ("order");
  CREATE INDEX "footer_languages_parent_idx" ON "footer_languages" USING btree ("parent_id");
  CREATE INDEX "_footer_v_version_columns_links_order_idx" ON "_footer_v_version_columns_links" USING btree ("_order");
  CREATE INDEX "_footer_v_version_columns_links_parent_id_idx" ON "_footer_v_version_columns_links" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_footer_v_version_columns_links_localized_locale_parent_id_u" ON "_footer_v_version_columns_links_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_footer_v_version_columns_links_localized_parent_id_idx" ON "_footer_v_version_columns_links_localized" USING btree ("_parent_id");
  CREATE INDEX "_footer_v_version_columns_order_idx" ON "_footer_v_version_columns" USING btree ("_order");
  CREATE INDEX "_footer_v_version_columns_parent_id_idx" ON "_footer_v_version_columns" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_footer_v_version_columns_localized_locale_parent_id_unique" ON "_footer_v_version_columns_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_footer_v_version_columns_localized_parent_id_idx" ON "_footer_v_version_columns_localized" USING btree ("_parent_id");
  CREATE INDEX "_footer_v_version_languages_order_idx" ON "_footer_v_version_languages" USING btree ("order");
  CREATE INDEX "_footer_v_version_languages_parent_idx" ON "_footer_v_version_languages" USING btree ("parent_id");
  CREATE INDEX "_footer_v_parent_idx" ON "_footer_v" USING btree ("parent_id");
  CREATE INDEX "_footer_v_version_version_site_idx" ON "_footer_v" USING btree ("version_site_id");
  CREATE INDEX "_footer_v_version_version_updated_by_idx" ON "_footer_v" USING btree ("version_updated_by_id");
  CREATE INDEX "_footer_v_version_version_updated_at_idx" ON "_footer_v" USING btree ("version_updated_at");
  CREATE INDEX "_footer_v_version_version_created_at_idx" ON "_footer_v" USING btree ("version_created_at");
  CREATE INDEX "_footer_v_version_version__status_idx" ON "_footer_v" USING btree ("version__status");
  CREATE INDEX "_footer_v_created_at_idx" ON "_footer_v" USING btree ("created_at");
  CREATE INDEX "_footer_v_updated_at_idx" ON "_footer_v" USING btree ("updated_at");
  CREATE INDEX "_footer_v_snapshot_idx" ON "_footer_v" USING btree ("snapshot");
  CREATE INDEX "_footer_v_published_locale_idx" ON "_footer_v" USING btree ("published_locale");
  CREATE INDEX "_footer_v_latest_idx" ON "_footer_v" USING btree ("latest");
  CREATE UNIQUE INDEX "_footer_v_localized_locale_parent_id_unique" ON "_footer_v_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_footer_v_localized_parent_id_idx" ON "_footer_v_localized" USING btree ("_parent_id");
  CREATE INDEX "_footer_v_rels_order_idx" ON "_footer_v_rels" USING btree ("order");
  CREATE INDEX "_footer_v_rels_parent_idx" ON "_footer_v_rels" USING btree ("parent_id");
  CREATE INDEX "_footer_v_rels_path_idx" ON "_footer_v_rels" USING btree ("path");
  CREATE INDEX "_footer_v_rels_pages_id_idx" ON "_footer_v_rels" USING btree ("pages_id");
  CREATE INDEX "_footer_v_rels_posts_id_idx" ON "_footer_v_rels" USING btree ("posts_id");
  CREATE INDEX "_footer_v_rels_projects_id_idx" ON "_footer_v_rels" USING btree ("projects_id");
  CREATE INDEX "_footer_v_rels_categories_id_idx" ON "_footer_v_rels" USING btree ("categories_id");
  CREATE INDEX "projects_links_order_idx" ON "projects_links" USING btree ("_order");
  CREATE INDEX "projects_links_parent_id_idx" ON "projects_links" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_media_text_text_parts_order_idx" ON "projects_blocks_media_text_text_parts" USING btree ("_order");
  CREATE INDEX "projects_blocks_media_text_text_parts_parent_id_idx" ON "projects_blocks_media_text_text_parts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "projects_blocks_media_text_text_parts_localized_locale_paren" ON "projects_blocks_media_text_text_parts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "projects_blocks_media_text_text_parts_localized_parent_i_idx" ON "projects_blocks_media_text_text_parts_localized" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_media_text_images_order_idx" ON "projects_blocks_media_text_images" USING btree ("_order");
  CREATE INDEX "projects_blocks_media_text_images_parent_id_idx" ON "projects_blocks_media_text_images" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_media_text_images_image_idx" ON "projects_blocks_media_text_images" USING btree ("image_id");
  CREATE INDEX "projects_blocks_media_text_links_order_idx" ON "projects_blocks_media_text_links" USING btree ("_order");
  CREATE INDEX "projects_blocks_media_text_links_parent_id_idx" ON "projects_blocks_media_text_links" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_media_text_order_idx" ON "projects_blocks_media_text" USING btree ("_order");
  CREATE INDEX "projects_blocks_media_text_parent_id_idx" ON "projects_blocks_media_text" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_media_text_path_idx" ON "projects_blocks_media_text" USING btree ("_path");
  CREATE UNIQUE INDEX "projects_blocks_media_text_localized_locale_parent_id_unique" ON "projects_blocks_media_text_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "projects_blocks_media_text_localized_parent_id_idx" ON "projects_blocks_media_text_localized" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_media_grid_images_order_idx" ON "projects_blocks_media_grid_images" USING btree ("_order");
  CREATE INDEX "projects_blocks_media_grid_images_parent_id_idx" ON "projects_blocks_media_grid_images" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_media_grid_images_image_idx" ON "projects_blocks_media_grid_images" USING btree ("image_id");
  CREATE INDEX "projects_blocks_media_grid_order_idx" ON "projects_blocks_media_grid" USING btree ("_order");
  CREATE INDEX "projects_blocks_media_grid_parent_id_idx" ON "projects_blocks_media_grid" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_media_grid_path_idx" ON "projects_blocks_media_grid" USING btree ("_path");
  CREATE INDEX "projects_blocks_video_text_parts_order_idx" ON "projects_blocks_video_text_parts" USING btree ("_order");
  CREATE INDEX "projects_blocks_video_text_parts_parent_id_idx" ON "projects_blocks_video_text_parts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "projects_blocks_video_text_parts_localized_locale_parent_id_" ON "projects_blocks_video_text_parts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "projects_blocks_video_text_parts_localized_parent_id_idx" ON "projects_blocks_video_text_parts_localized" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_video_images_order_idx" ON "projects_blocks_video_images" USING btree ("_order");
  CREATE INDEX "projects_blocks_video_images_parent_id_idx" ON "projects_blocks_video_images" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_video_images_image_idx" ON "projects_blocks_video_images" USING btree ("image_id");
  CREATE INDEX "projects_blocks_video_order_idx" ON "projects_blocks_video" USING btree ("_order");
  CREATE INDEX "projects_blocks_video_parent_id_idx" ON "projects_blocks_video" USING btree ("_parent_id");
  CREATE INDEX "projects_blocks_video_path_idx" ON "projects_blocks_video" USING btree ("_path");
  CREATE INDEX "projects_blocks_video_video_idx" ON "projects_blocks_video" USING btree ("video_id");
  CREATE INDEX "projects_blocks_video_poster_idx" ON "projects_blocks_video" USING btree ("poster_id");
  CREATE UNIQUE INDEX "projects_blocks_video_localized_locale_parent_id_unique" ON "projects_blocks_video_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "projects_blocks_video_localized_parent_id_idx" ON "projects_blocks_video_localized" USING btree ("_parent_id");
  CREATE INDEX "projects_languages_order_idx" ON "projects_languages" USING btree ("order");
  CREATE INDEX "projects_languages_parent_idx" ON "projects_languages" USING btree ("parent_id");
  CREATE INDEX "_projects_v_version_links_order_idx" ON "_projects_v_version_links" USING btree ("_order");
  CREATE INDEX "_projects_v_version_links_parent_id_idx" ON "_projects_v_version_links" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_media_text_text_parts_order_idx" ON "_projects_v_blocks_media_text_text_parts" USING btree ("_order");
  CREATE INDEX "_projects_v_blocks_media_text_text_parts_parent_id_idx" ON "_projects_v_blocks_media_text_text_parts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_projects_v_blocks_media_text_text_parts_localized_locale_pa" ON "_projects_v_blocks_media_text_text_parts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_projects_v_blocks_media_text_text_parts_localized_paren_idx" ON "_projects_v_blocks_media_text_text_parts_localized" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_media_text_images_order_idx" ON "_projects_v_blocks_media_text_images" USING btree ("_order");
  CREATE INDEX "_projects_v_blocks_media_text_images_parent_id_idx" ON "_projects_v_blocks_media_text_images" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_media_text_images_image_idx" ON "_projects_v_blocks_media_text_images" USING btree ("image_id");
  CREATE INDEX "_projects_v_blocks_media_text_links_order_idx" ON "_projects_v_blocks_media_text_links" USING btree ("_order");
  CREATE INDEX "_projects_v_blocks_media_text_links_parent_id_idx" ON "_projects_v_blocks_media_text_links" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_media_text_order_idx" ON "_projects_v_blocks_media_text" USING btree ("_order");
  CREATE INDEX "_projects_v_blocks_media_text_parent_id_idx" ON "_projects_v_blocks_media_text" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_media_text_path_idx" ON "_projects_v_blocks_media_text" USING btree ("_path");
  CREATE UNIQUE INDEX "_projects_v_blocks_media_text_localized_locale_parent_id_uni" ON "_projects_v_blocks_media_text_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_projects_v_blocks_media_text_localized_parent_id_idx" ON "_projects_v_blocks_media_text_localized" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_media_grid_images_order_idx" ON "_projects_v_blocks_media_grid_images" USING btree ("_order");
  CREATE INDEX "_projects_v_blocks_media_grid_images_parent_id_idx" ON "_projects_v_blocks_media_grid_images" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_media_grid_images_image_idx" ON "_projects_v_blocks_media_grid_images" USING btree ("image_id");
  CREATE INDEX "_projects_v_blocks_media_grid_order_idx" ON "_projects_v_blocks_media_grid" USING btree ("_order");
  CREATE INDEX "_projects_v_blocks_media_grid_parent_id_idx" ON "_projects_v_blocks_media_grid" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_media_grid_path_idx" ON "_projects_v_blocks_media_grid" USING btree ("_path");
  CREATE INDEX "_projects_v_blocks_video_text_parts_order_idx" ON "_projects_v_blocks_video_text_parts" USING btree ("_order");
  CREATE INDEX "_projects_v_blocks_video_text_parts_parent_id_idx" ON "_projects_v_blocks_video_text_parts" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_projects_v_blocks_video_text_parts_localized_locale_parent_" ON "_projects_v_blocks_video_text_parts_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_projects_v_blocks_video_text_parts_localized_parent_id_idx" ON "_projects_v_blocks_video_text_parts_localized" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_video_images_order_idx" ON "_projects_v_blocks_video_images" USING btree ("_order");
  CREATE INDEX "_projects_v_blocks_video_images_parent_id_idx" ON "_projects_v_blocks_video_images" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_video_images_image_idx" ON "_projects_v_blocks_video_images" USING btree ("image_id");
  CREATE INDEX "_projects_v_blocks_video_order_idx" ON "_projects_v_blocks_video" USING btree ("_order");
  CREATE INDEX "_projects_v_blocks_video_parent_id_idx" ON "_projects_v_blocks_video" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_blocks_video_path_idx" ON "_projects_v_blocks_video" USING btree ("_path");
  CREATE INDEX "_projects_v_blocks_video_video_idx" ON "_projects_v_blocks_video" USING btree ("video_id");
  CREATE INDEX "_projects_v_blocks_video_poster_idx" ON "_projects_v_blocks_video" USING btree ("poster_id");
  CREATE UNIQUE INDEX "_projects_v_blocks_video_localized_locale_parent_id_unique" ON "_projects_v_blocks_video_localized" USING btree ("_locale","_parent_id");
  CREATE INDEX "_projects_v_blocks_video_localized_parent_id_idx" ON "_projects_v_blocks_video_localized" USING btree ("_parent_id");
  CREATE INDEX "_projects_v_version_languages_order_idx" ON "_projects_v_version_languages" USING btree ("order");
  CREATE INDEX "_projects_v_version_languages_parent_idx" ON "_projects_v_version_languages" USING btree ("parent_id");
  ALTER TABLE "media" ADD CONSTRAINT "media_poster_id_media_id_fk" FOREIGN KEY ("poster_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "media" ADD CONSTRAINT "media_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages" ADD CONSTRAINT "pages_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v" ADD CONSTRAINT "_pages_v_version_updated_by_id_users_id_fk" FOREIGN KEY ("version_updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "posts" ADD CONSTRAINT "posts_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "posts" ADD CONSTRAINT "posts_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_posts_v" ADD CONSTRAINT "_posts_v_version_category_id_categories_id_fk" FOREIGN KEY ("version_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_posts_v" ADD CONSTRAINT "_posts_v_version_updated_by_id_users_id_fk" FOREIGN KEY ("version_updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "redirects" ADD CONSTRAINT "redirects_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "site_settings" ADD CONSTRAINT "site_settings_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "navigation" ADD CONSTRAINT "navigation_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "navigation_rels" ADD CONSTRAINT "navigation_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "footer" ADD CONSTRAINT "footer_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "footer_rels" ADD CONSTRAINT "footer_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects" ADD CONSTRAINT "projects_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "projects" ADD CONSTRAINT "projects_cover_id_media_id_fk" FOREIGN KEY ("cover_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "projects" ADD CONSTRAINT "projects_logo_id_media_id_fk" FOREIGN KEY ("logo_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "projects" ADD CONSTRAINT "projects_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_pages_fk" FOREIGN KEY ("pages_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_projects_fk" FOREIGN KEY ("projects_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "projects_rels" ADD CONSTRAINT "projects_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v" ADD CONSTRAINT "_projects_v_version_category_id_categories_id_fk" FOREIGN KEY ("version_category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v" ADD CONSTRAINT "_projects_v_version_cover_id_media_id_fk" FOREIGN KEY ("version_cover_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v" ADD CONSTRAINT "_projects_v_version_logo_id_media_id_fk" FOREIGN KEY ("version_logo_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v" ADD CONSTRAINT "_projects_v_version_updated_by_id_users_id_fk" FOREIGN KEY ("version_updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_pages_fk" FOREIGN KEY ("pages_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_projects_fk" FOREIGN KEY ("projects_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_projects_v_rels" ADD CONSTRAINT "_projects_v_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "media_poster_idx" ON "media" USING btree ("poster_id");
  CREATE INDEX "media_updated_by_idx" ON "media" USING btree ("updated_by_id");
  CREATE INDEX "pages_updated_by_idx" ON "pages" USING btree ("updated_by_id");
  CREATE INDEX "pages_deleted_at_idx" ON "pages" USING btree ("deleted_at");
  CREATE INDEX "_pages_v_version_version_updated_by_idx" ON "_pages_v" USING btree ("version_updated_by_id");
  CREATE INDEX "_pages_v_version_version_deleted_at_idx" ON "_pages_v" USING btree ("version_deleted_at");
  CREATE INDEX "posts_category_idx" ON "posts" USING btree ("category_id");
  CREATE INDEX "posts_updated_by_idx" ON "posts" USING btree ("updated_by_id");
  CREATE INDEX "posts_deleted_at_idx" ON "posts" USING btree ("deleted_at");
  CREATE INDEX "_posts_v_version_version_category_idx" ON "_posts_v" USING btree ("version_category_id");
  CREATE INDEX "_posts_v_version_version_updated_by_idx" ON "_posts_v" USING btree ("version_updated_by_id");
  CREATE INDEX "_posts_v_version_version_deleted_at_idx" ON "_posts_v" USING btree ("version_deleted_at");
  CREATE INDEX "redirects_updated_by_idx" ON "redirects" USING btree ("updated_by_id");
  CREATE INDEX "site_settings_updated_by_idx" ON "site_settings" USING btree ("updated_by_id");
  CREATE INDEX "site_settings__status_idx" ON "site_settings" USING btree ("_status");
  CREATE INDEX "navigation_updated_by_idx" ON "navigation" USING btree ("updated_by_id");
  CREATE INDEX "navigation__status_idx" ON "navigation" USING btree ("_status");
  CREATE INDEX "navigation_rels_categories_id_idx" ON "navigation_rels" USING btree ("categories_id");
  CREATE INDEX "footer_updated_by_idx" ON "footer" USING btree ("updated_by_id");
  CREATE INDEX "footer__status_idx" ON "footer" USING btree ("_status");
  CREATE INDEX "footer_rels_categories_id_idx" ON "footer_rels" USING btree ("categories_id");
  CREATE INDEX "projects_category_idx" ON "projects" USING btree ("category_id");
  CREATE INDEX "projects_cover_idx" ON "projects" USING btree ("cover_id");
  CREATE INDEX "projects_logo_idx" ON "projects" USING btree ("logo_id");
  CREATE INDEX "projects_updated_by_idx" ON "projects" USING btree ("updated_by_id");
  CREATE INDEX "projects_deleted_at_idx" ON "projects" USING btree ("deleted_at");
  CREATE INDEX "projects_rels_pages_id_idx" ON "projects_rels" USING btree ("pages_id");
  CREATE INDEX "projects_rels_posts_id_idx" ON "projects_rels" USING btree ("posts_id");
  CREATE INDEX "projects_rels_projects_id_idx" ON "projects_rels" USING btree ("projects_id");
  CREATE INDEX "projects_rels_categories_id_idx" ON "projects_rels" USING btree ("categories_id");
  CREATE INDEX "_projects_v_version_version_category_idx" ON "_projects_v" USING btree ("version_category_id");
  CREATE INDEX "_projects_v_version_version_cover_idx" ON "_projects_v" USING btree ("version_cover_id");
  CREATE INDEX "_projects_v_version_version_logo_idx" ON "_projects_v" USING btree ("version_logo_id");
  CREATE INDEX "_projects_v_version_version_updated_by_idx" ON "_projects_v" USING btree ("version_updated_by_id");
  CREATE INDEX "_projects_v_version_version_deleted_at_idx" ON "_projects_v" USING btree ("version_deleted_at");
  CREATE INDEX "_projects_v_rels_pages_id_idx" ON "_projects_v_rels" USING btree ("pages_id");
  CREATE INDEX "_projects_v_rels_posts_id_idx" ON "_projects_v_rels" USING btree ("posts_id");
  CREATE INDEX "_projects_v_rels_projects_id_idx" ON "_projects_v_rels" USING btree ("projects_id");
  CREATE INDEX "_projects_v_rels_categories_id_idx" ON "_projects_v_rels" USING btree ("categories_id");
  CREATE INDEX "payload_locked_documents_rels_categories_id_idx" ON "payload_locked_documents_rels" USING btree ("categories_id");`)
  await db.execute(sql`
    CREATE UNIQUE INDEX "pages_fixed_template_unique" ON "pages" USING btree ("site_id", "template") WHERE "template" <> 'standard';
  `);
  await backfillContentModel({ db, payload, req });
}

export async function down(): Promise<void> {
  throw new Error("Use the previous application image on the upgraded schema or restore a verified pre-upgrade backup.");
}
