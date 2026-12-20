CREATE TABLE "mark_plan" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"audio" text NOT NULL,
	"seconds" double precision NOT NULL,
	"sets" jsonb NOT NULL,
	"outline" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mark_plan_workspace_id_track_id_audio_key" UNIQUE("workspace_id","track_id","audio")
);
--> statement-breakpoint
ALTER TABLE "download_mark" ADD COLUMN "short_mark" text;--> statement-breakpoint
ALTER TABLE "mark_plan" ADD CONSTRAINT "mark_plan_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_plan" ADD CONSTRAINT "mark_plan_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "download_mark" ADD CONSTRAINT "download_mark_workspace_id_short_mark_key" UNIQUE("workspace_id","short_mark");--> statement-breakpoint
ALTER TABLE "download_mark" ADD CONSTRAINT "download_mark_short_mark_check" CHECK ("download_mark"."short_mark" ~ '^[0-9a-f]{5}$');