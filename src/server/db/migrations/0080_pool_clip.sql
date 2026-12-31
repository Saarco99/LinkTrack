CREATE TABLE "pool_clip" (
	"entry_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version" uuid DEFAULT gen_random_uuid() NOT NULL,
	"audio_id" uuid NOT NULL,
	"start_seconds" integer NOT NULL,
	"storage_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "clip_start_seconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_clip" ADD CONSTRAINT "pool_clip_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_clip" ADD CONSTRAINT "pool_clip_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pool_clip_audio_id_idx" ON "pool_clip" USING btree ("audio_id");--> statement-breakpoint
ALTER TABLE "pool_entry" ADD CONSTRAINT "pool_entry_clip_start_check" CHECK ("pool_entry"."clip_start_seconds" >= 0);--> statement-breakpoint
-- Tracks that are in already start at their best moment, as a new one is offered to.
UPDATE "pool_entry" SET "clip_start_seconds" = "track"."highlight_seconds"
FROM "track"
WHERE "track"."workspace_id" = "pool_entry"."workspace_id" AND "track"."id" = "pool_entry"."track_id"
	AND "track"."highlight_seconds" IS NOT NULL;
