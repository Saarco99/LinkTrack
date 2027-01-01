CREATE TYPE "public"."artist_page_report_decision" AS ENUM('taken_down', 'kept');--> statement-breakpoint
CREATE TYPE "public"."artist_page_report_reason" AS ENUM('not_theirs', 'pretends', 'illegal', 'other');--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'artist_page_taken_down';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'artist_page_brought_back';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'artist_page_reports_closed';--> statement-breakpoint
CREATE TABLE "artist_page_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"reason" "artist_page_report_reason" NOT NULL,
	"words" text,
	"email" text,
	"decision" "artist_page_report_decision",
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artist_page_report_decided_check" CHECK (("artist_page_report"."decision" is null) = ("artist_page_report"."decided_at" is null))
);
--> statement-breakpoint
ALTER TABLE "artist_page" ADD COLUMN "taken_down_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "artist_page" ADD COLUMN "taken_down_reason" text;--> statement-breakpoint
ALTER TABLE "artist_page_report" ADD CONSTRAINT "artist_page_report_workspace_id_artist_page_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."artist_page"("workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artist_page_report_workspace_id_idx" ON "artist_page_report" USING btree ("workspace_id","created_at");--> statement-breakpoint
ALTER TABLE "artist_page" ADD CONSTRAINT "artist_page_taken_down_check" CHECK (("artist_page"."taken_down_at" is null) = ("artist_page"."taken_down_reason" is null));