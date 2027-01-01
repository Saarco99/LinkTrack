CREATE TYPE "public"."artist_page_look" AS ENUM('classic', 'headliner');--> statement-breakpoint
CREATE TYPE "public"."artist_page_part_kind" AS ENUM('link', 'release', 'shows', 'text', 'booking');--> statement-breakpoint
CREATE TABLE "artist_page" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"is_on" boolean DEFAULT false NOT NULL,
	"was_on" boolean DEFAULT false NOT NULL,
	"look" "artist_page_look" DEFAULT 'classic' NOT NULL,
	"accent" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artist_page_accent_check" CHECK ("artist_page"."accent" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "artist_page_was_on_check" CHECK ("artist_page"."was_on" or not "artist_page"."is_on")
);
--> statement-breakpoint
CREATE TABLE "artist_page_address" (
	"address" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"replaced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artist_page_address_address_check" CHECK ("artist_page_address"."address" ~ '^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$')
);
--> statement-breakpoint
CREATE TABLE "artist_page_part" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "artist_page_part_kind" NOT NULL,
	"position" smallint NOT NULL,
	"is_on" boolean DEFAULT true NOT NULL,
	"stands_out" boolean DEFAULT false NOT NULL,
	"show_from" date,
	"hide_after" date,
	"title" text,
	"note" text,
	"url" text,
	"email" text,
	"shows" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"track_id" uuid,
	"picture_id" text,
	"picture_storage_key" text,
	"picture_content_type" text,
	"picture_size_bytes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artist_page_part_picture_id_key" UNIQUE("picture_id"),
	CONSTRAINT "artist_page_part_picture_storage_key_key" UNIQUE("picture_storage_key"),
	CONSTRAINT "artist_page_part_link_check" CHECK (("artist_page_part"."kind" = 'link') = ("artist_page_part"."url" is not null) and ("artist_page_part"."kind" = 'link' or (not "artist_page_part"."stands_out" and "artist_page_part"."picture_id" is null))),
	CONSTRAINT "artist_page_part_release_check" CHECK (("artist_page_part"."kind" = 'release') = ("artist_page_part"."track_id" is not null)),
	CONSTRAINT "artist_page_part_booking_check" CHECK (("artist_page_part"."kind" = 'booking') = ("artist_page_part"."email" is not null)),
	CONSTRAINT "artist_page_part_title_check" CHECK ("artist_page_part"."title" is not null or "artist_page_part"."kind" in ('release', 'text')),
	CONSTRAINT "artist_page_part_url_check" CHECK ("artist_page_part"."url" ~ '^https://' and char_length("artist_page_part"."url") <= 2000),
	CONSTRAINT "artist_page_part_shows_check" CHECK (jsonb_typeof("artist_page_part"."shows") = 'array'),
	CONSTRAINT "artist_page_part_days_check" CHECK ("artist_page_part"."show_from" <= "artist_page_part"."hide_after"),
	CONSTRAINT "artist_page_part_picture_check" CHECK (num_nonnulls("artist_page_part"."picture_id", "artist_page_part"."picture_storage_key", "artist_page_part"."picture_content_type", "artist_page_part"."picture_size_bytes") in (0, 4) and "artist_page_part"."picture_content_type" in ('image/webp', 'image/jpeg') and "artist_page_part"."picture_size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "artist_page" ADD CONSTRAINT "artist_page_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_page_address" ADD CONSTRAINT "artist_page_address_workspace_id_artist_page_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."artist_page"("workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_page_part" ADD CONSTRAINT "artist_page_part_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_page_part" ADD CONSTRAINT "artist_page_part_page_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."artist_page"("workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_page_part" ADD CONSTRAINT "artist_page_part_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "artist_page_address_current_key" ON "artist_page_address" USING btree ("workspace_id") WHERE "artist_page_address"."replaced_at" is null;--> statement-breakpoint
CREATE INDEX "artist_page_address_workspace_id_idx" ON "artist_page_address" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "artist_page_part_workspace_id_position_idx" ON "artist_page_part" USING btree ("workspace_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "artist_page_part_stands_out_key" ON "artist_page_part" USING btree ("workspace_id") WHERE "artist_page_part"."stands_out";--> statement-breakpoint
CREATE INDEX "artist_page_part_workspace_id_track_id_idx" ON "artist_page_part" USING btree ("workspace_id","track_id");