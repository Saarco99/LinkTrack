CREATE TABLE "private_pool_download" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"downloaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "private_pool_track" ADD COLUMN "download_file" "pool_download_file";--> statement-breakpoint
ALTER TABLE "private_pool_download" ADD CONSTRAINT "private_pool_download_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_download" ADD CONSTRAINT "private_pool_download_user_id_listener_profile_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_download" ADD CONSTRAINT "private_pool_download_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "private_pool_download_workspace_id_track_id_idx" ON "private_pool_download" USING btree ("workspace_id","track_id");--> statement-breakpoint
CREATE INDEX "private_pool_download_user_id_downloaded_at_idx" ON "private_pool_download" USING btree ("user_id","downloaded_at");