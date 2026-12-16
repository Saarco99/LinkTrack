ALTER TABLE "campaign" ADD COLUMN "feedback_before_download" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "play_limit" integer;--> statement-breakpoint
ALTER TABLE "listen_link" ADD COLUMN "play_limit" integer;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_play_limit_check" CHECK ("campaign"."play_limit" between 1 and 100);--> statement-breakpoint
ALTER TABLE "listen_link" ADD CONSTRAINT "listen_link_play_limit_check" CHECK ("listen_link"."play_limit" between 1 and 100);--> statement-breakpoint
-- Every recipient now gets its listening link when it is added, so the artist
-- can set downloads and a play limit per recipient before sending. Recipients
-- added earlier get theirs here, with the campaign's settings.
INSERT INTO "listen_link" ("workspace_id", "campaign_recipient_id", "allow_download")
SELECT "campaign_recipient"."workspace_id", "campaign_recipient"."id", "campaign"."allow_download"
FROM "campaign_recipient"
INNER JOIN "campaign"
  ON "campaign"."workspace_id" = "campaign_recipient"."workspace_id"
  AND "campaign"."id" = "campaign_recipient"."campaign_id"
ON CONFLICT ("campaign_recipient_id") DO NOTHING;
