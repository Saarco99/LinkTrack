ALTER TYPE "public"."message_kind" ADD VALUE 'follow_up';--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD COLUMN "follow_up_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "campaign_recipient_workspace_id_follow_up_at_idx" ON "campaign_recipient" USING btree ("workspace_id","follow_up_at");