CREATE TYPE "public"."pool_download_file" AS ENUM('mp3', 'upload');--> statement-breakpoint
CREATE TYPE "public"."pool_downloads" AS ENUM('ask', 'everybody', 'nobody');--> statement-breakpoint
ALTER TYPE "public"."pool_news_kind" ADD VALUE 'download_allowed';--> statement-breakpoint
CREATE TABLE "pool_download" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"downloaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "download_mark" DROP CONSTRAINT "download_mark_owner_check";--> statement-breakpoint
ALTER TABLE "download_mark" ADD COLUMN "listener_user_id" uuid;--> statement-breakpoint
ALTER TABLE "download_mark" ADD COLUMN "from_pool" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "downloads" "pool_downloads" DEFAULT 'ask' NOT NULL;--> statement-breakpoint
-- A question is a message: not to an artist who takes none about the track, until they choose.
UPDATE "pool_entry" SET "downloads" = 'nobody' WHERE NOT "takes_messages";--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "download_file" "pool_download_file" DEFAULT 'mp3' NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "gone_downloaders" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_message" ADD COLUMN "asks_download" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_message" ADD COLUMN "allowed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pool_message" ADD COLUMN "declined_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pool_download" ADD CONSTRAINT "pool_download_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_download" ADD CONSTRAINT "pool_download_user_id_listener_profile_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_download" ADD CONSTRAINT "pool_download_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pool_download_entry_id_idx" ON "pool_download" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "pool_download_user_id_downloaded_at_idx" ON "pool_download" USING btree ("user_id","downloaded_at");--> statement-breakpoint
ALTER TABLE "download_mark" ADD CONSTRAINT "download_mark_listener_user_id_listener_profile_user_id_fk" FOREIGN KEY ("listener_user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pool_message_question_key" ON "pool_message" USING btree ("chat_id","entry_id") WHERE "pool_message"."asks_download";--> statement-breakpoint
ALTER TABLE "download_mark" ADD CONSTRAINT "download_mark_listener_user_id_track_id_key" UNIQUE("listener_user_id","track_id");--> statement-breakpoint
ALTER TABLE "download_mark" ADD CONSTRAINT "download_mark_owner_check" CHECK (case when "download_mark"."from_pool"
        then num_nonnulls("download_mark"."listen_link_id", "download_mark"."catalog_link_id") = 0
        else "download_mark"."listener_user_id" is null
          and num_nonnulls("download_mark"."listen_link_id", "download_mark"."catalog_link_id") = 1 end);--> statement-breakpoint
ALTER TABLE "pool_message" ADD CONSTRAINT "pool_message_question_check" CHECK (case when "pool_message"."asks_download"
        then not "pool_message"."from_artist" and num_nonnulls("pool_message"."allowed_at", "pool_message"."declined_at") <= 1
        else num_nonnulls("pool_message"."allowed_at", "pool_message"."declined_at") = 0 end);