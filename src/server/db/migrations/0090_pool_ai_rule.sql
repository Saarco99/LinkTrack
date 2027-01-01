ALTER TYPE "public"."pool_report_reason" ADD VALUE 'made_by_ai' BEFORE 'illegal';--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "statement_version" smallint DEFAULT 1 NOT NULL;