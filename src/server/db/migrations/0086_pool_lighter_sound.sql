CREATE TABLE "pool_copy" (
	"entry_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version" uuid DEFAULT gen_random_uuid() NOT NULL,
	"audio_id" uuid NOT NULL,
	"storage_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pool_copy" ADD CONSTRAINT "pool_copy_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_copy" ADD CONSTRAINT "pool_copy_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pool_copy_audio_id_idx" ON "pool_copy" USING btree ("audio_id");