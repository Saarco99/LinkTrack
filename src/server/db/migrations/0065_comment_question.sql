ALTER TABLE "feedback" ADD COLUMN "comment_question" text;
--> statement-breakpoint
-- Deleting a contact cleared what they wrote, but not the version they
-- preferred. No screen showed it until now. Entries that still hold a name or
-- a comment were let go by a merge, not by deleting the person.
UPDATE "feedback" SET "preferred_version" = NULL
FROM "listen_link", "campaign_recipient"
WHERE "listen_link"."workspace_id" = "feedback"."workspace_id"
  AND "listen_link"."id" = "feedback"."listen_link_id"
  AND "campaign_recipient"."workspace_id" = "listen_link"."workspace_id"
  AND "campaign_recipient"."id" = "listen_link"."campaign_recipient_id"
  AND "campaign_recipient"."contact_id" IS NULL
  AND "campaign_recipient"."merged_contact_id" IS NULL
  AND "campaign_recipient"."display_name_snapshot" IS NULL
  AND "feedback"."comment" IS NULL
  AND "feedback"."preferred_version" IS NOT NULL;
