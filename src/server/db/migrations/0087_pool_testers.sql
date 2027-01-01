ALTER TYPE "public"."admin_audit_action" ADD VALUE 'pool_tester_added';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'pool_tester_removed';--> statement-breakpoint
CREATE TABLE "pool_tester" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pool_tester_email_unique" UNIQUE("email")
);
