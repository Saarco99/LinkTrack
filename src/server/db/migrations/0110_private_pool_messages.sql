ALTER TABLE "pool_message" ADD COLUMN "track_id" uuid;--> statement-breakpoint
ALTER TABLE "pool_message" ADD CONSTRAINT "pool_message_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE SET NULL ("track_id") ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pool_message_track_id_idx" ON "pool_message" USING btree ("track_id");--> statement-breakpoint
ALTER TABLE "pool_message" ADD CONSTRAINT "pool_message_about_check" CHECK (num_nonnulls("pool_message"."entry_id", "pool_message"."track_id") <= 1);