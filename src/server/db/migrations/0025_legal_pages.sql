CREATE TYPE "public"."legal_page_slug" AS ENUM('terms', 'privacy', 'refunds');--> statement-breakpoint
CREATE TABLE "legal_page" (
	"slug" "legal_page_slug" PRIMARY KEY NOT NULL,
	"body" text NOT NULL,
	"published_body" text,
	"published_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legal_page_published_check" CHECK (("legal_page"."published_body" is null) = ("legal_page"."published_at" is null))
);
--> statement-breakpoint
ALTER TABLE "legal_page" ADD CONSTRAINT "legal_page_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;