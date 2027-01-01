ALTER TYPE "public"."pool_news_kind" ADD VALUE 'out_now';--> statement-breakpoint
CREATE TABLE "pool_out_now" (
	"track_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"artist" text,
	"agreed_at" timestamp with time zone,
	"told" integer
);
--> statement-breakpoint
ALTER TABLE "pool_out_now" ADD CONSTRAINT "pool_out_now_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_out_now" ADD CONSTRAINT "pool_out_now_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;