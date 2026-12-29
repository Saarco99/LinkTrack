ALTER TYPE "public"."admin_audit_action" ADD VALUE 'pool_comment_deleted';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'pool_comment_kept';--> statement-breakpoint
ALTER TABLE "pool_reaction" DROP CONSTRAINT "pool_reaction_pressed_check";--> statement-breakpoint
DROP INDEX "pool_report_open_key";--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD COLUMN "id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD COLUMN "contact_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD COLUMN "comment" text;--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD COLUMN "commented_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD COLUMN "comment_removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pool_report" ADD COLUMN "about_comment" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_report" ADD COLUMN "comment_user_id" uuid;--> statement-breakpoint
ALTER TABLE "pool_report" ADD COLUMN "comment" text;--> statement-breakpoint
ALTER TABLE "pool_report" ADD CONSTRAINT "pool_report_comment_user_id_user_id_fk" FOREIGN KEY ("comment_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pool_report_open_comment_key" ON "pool_report" USING btree ("entry_id","comment_user_id") WHERE "pool_report"."decided_at" is null and "pool_report"."about_comment";--> statement-breakpoint
CREATE INDEX "pool_report_comment_user_idx" ON "pool_report" USING btree ("comment_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pool_report_open_key" ON "pool_report" USING btree ("entry_id","reporter_user_id") WHERE "pool_report"."decided_at" is null and not "pool_report"."about_comment";--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD CONSTRAINT "pool_reaction_id_key" UNIQUE("id");--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD CONSTRAINT "pool_reaction_not_empty_check" CHECK (num_nonnulls("pool_reaction"."liked_at", "pool_reaction"."would_play_at", "pool_reaction"."contact_at", "pool_reaction"."comment", "pool_reaction"."comment_removed_at") > 0);--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD CONSTRAINT "pool_reaction_comment_check" CHECK (("pool_reaction"."comment" is null) = ("pool_reaction"."commented_at" is null));