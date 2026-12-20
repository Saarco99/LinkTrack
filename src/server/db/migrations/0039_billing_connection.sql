ALTER TYPE "public"."admin_audit_action" ADD VALUE 'billing_connected';--> statement-breakpoint
CREATE TABLE "billing_connection" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"provider" text NOT NULL,
	"products" jsonb NOT NULL,
	"webhook_id" text,
	"webhook_url" text,
	"webhook_secret_encrypted" text,
	"catalog_version" integer,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_connection_one_row_check" CHECK ("billing_connection"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "billing_connection" ADD CONSTRAINT "billing_connection_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;