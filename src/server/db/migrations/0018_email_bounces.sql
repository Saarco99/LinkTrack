CREATE TYPE "public"."bounce_reason" AS ENUM('address_unknown', 'mailbox_full', 'blocked', 'other');--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "email_bounced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "bounced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "bounce_reason" "bounce_reason";--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "bounce_status" text;--> statement-breakpoint
CREATE INDEX "message_workspace_id_bounced_at_idx" ON "message" USING btree ("workspace_id","bounced_at") WHERE "message"."bounced_at" is not null;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_email_bounced_at_check" CHECK ("contact"."email_bounced_at" is null or "contact"."email" is not null);--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_bounce_check" CHECK (("message"."bounced_at" is null) = ("message"."bounce_reason" is null) and ("message"."bounce_status" is null or ("message"."bounced_at" is not null and "message"."bounce_status" ~ '^[245]\.[0-9]{1,3}\.[0-9]{1,3}$')));