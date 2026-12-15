CREATE TABLE "track_audio" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"original_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"duration_ms" integer,
	"peaks" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_audio_track_id_key" UNIQUE("track_id"),
	CONSTRAINT "track_audio_storage_key_key" UNIQUE("storage_key"),
	CONSTRAINT "track_audio_content_type_check" CHECK ("track_audio"."content_type" in ('audio/wav', 'audio/mpeg')),
	CONSTRAINT "track_audio_size_check" CHECK ("track_audio"."size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "track_audio" ADD CONSTRAINT "track_audio_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_audio" ADD CONSTRAINT "track_audio_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;