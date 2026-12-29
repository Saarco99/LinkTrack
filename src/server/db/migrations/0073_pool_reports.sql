CREATE TYPE "public"."pool_report_decision" AS ENUM('taken_out', 'kept');--> statement-breakpoint
CREATE TYPE "public"."pool_report_reason" AS ENUM('not_theirs', 'illegal', 'misleading', 'other');--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'pool_track_taken_out';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'pool_track_put_back';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'pool_reports_closed';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'pool_blocked';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'pool_unblocked';--> statement-breakpoint
CREATE TABLE "pool_block" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pool_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"reporter_user_id" uuid,
	"reason" "pool_report_reason" NOT NULL,
	"words" text,
	"decision" "pool_report_decision",
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pool_report_decided_check" CHECK (("pool_report"."decision" is null) = ("pool_report"."decided_at" is null))
);
--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "removed_reason" text;--> statement-breakpoint
ALTER TABLE "pool_block" ADD CONSTRAINT "pool_block_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_report" ADD CONSTRAINT "pool_report_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_report" ADD CONSTRAINT "pool_report_reporter_user_id_user_id_fk" FOREIGN KEY ("reporter_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_report" ADD CONSTRAINT "pool_report_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pool_report_open_key" ON "pool_report" USING btree ("entry_id","reporter_user_id") WHERE "pool_report"."decided_at" is null;--> statement-breakpoint
CREATE INDEX "pool_report_entry_id_idx" ON "pool_report" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "pool_report_reporter_idx" ON "pool_report" USING btree ("reporter_user_id","created_at");--> statement-breakpoint
ALTER TABLE "pool_entry" ADD CONSTRAINT "pool_entry_removed_check" CHECK (("pool_entry"."removed_at" is null) = ("pool_entry"."removed_reason" is null));