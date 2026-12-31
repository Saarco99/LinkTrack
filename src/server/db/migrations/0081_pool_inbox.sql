CREATE TYPE "public"."pool_news_kind" AS ENUM('liked_ends', 'top_ten', 'listeners', 'time_over');--> statement-breakpoint
CREATE TABLE "pool_chat" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"listener_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"artist_read_at" timestamp with time zone,
	"listener_read_at" timestamp with time zone,
	"artist_blocked_at" timestamp with time zone,
	"listener_blocked_at" timestamp with time zone,
	"email_shared_at" timestamp with time zone,
	CONSTRAINT "pool_chat_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "pool_chat_workspace_id_listener_key" UNIQUE("workspace_id","listener_user_id")
);
--> statement-breakpoint
CREATE TABLE "pool_chat_block" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pool_chat_block_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "pool_inbox_email" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"turned_off_at" timestamp with time zone,
	"last_sent_at" timestamp with time zone,
	"off_key" uuid DEFAULT gen_random_uuid() NOT NULL,
	CONSTRAINT "pool_inbox_email_off_key_key" UNIQUE("off_key")
);
--> statement-breakpoint
CREATE TABLE "pool_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"from_artist" boolean NOT NULL,
	"entry_id" uuid,
	"body" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "pool_message_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "pool_message_removed_check" CHECK (("pool_message"."body" is null) = ("pool_message"."removed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "pool_notification" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "pool_news_kind" NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"about_user_id" uuid,
	"number" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "pool_notification_once_key" UNIQUE NULLS NOT DISTINCT("user_id","kind","entry_id","about_user_id","number")
);
--> statement-breakpoint
ALTER TABLE "pool_report" RENAME COLUMN "about_comment" TO "about_message";--> statement-breakpoint
ALTER TABLE "pool_report" RENAME COLUMN "comment_user_id" TO "writer_user_id";--> statement-breakpoint
ALTER TABLE "pool_report" RENAME COLUMN "comment" TO "message";--> statement-breakpoint
ALTER TABLE "pool_reaction" DROP CONSTRAINT "pool_reaction_id_key";--> statement-breakpoint
ALTER TABLE "pool_reaction" DROP CONSTRAINT "pool_reaction_comment_check";--> statement-breakpoint
ALTER TABLE "pool_reaction" DROP CONSTRAINT "pool_reaction_not_empty_check";--> statement-breakpoint
ALTER TABLE "pool_report" DROP CONSTRAINT "pool_report_comment_user_id_user_id_fk";
--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" RENAME VALUE 'pool_comment_deleted' TO 'pool_message_deleted';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" RENAME VALUE 'pool_comment_kept' TO 'pool_message_kept';--> statement-breakpoint
DROP INDEX "pool_report_open_comment_key";--> statement-breakpoint
DROP INDEX "pool_report_comment_user_idx";--> statement-breakpoint
DROP INDEX "pool_report_open_key";--> statement-breakpoint
ALTER TABLE "pool_report" ALTER COLUMN "entry_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "takes_messages" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_report" ADD COLUMN "message_id" uuid;--> statement-breakpoint
ALTER TABLE "pool_report" ADD COLUMN "message_from_artist" boolean;--> statement-breakpoint
ALTER TABLE "pool_report" ADD COLUMN "messages_before" jsonb;--> statement-breakpoint
-- A comment or a shared address of a listener becomes their chat with the artist.
-- The artist could not mark a comment as read, so it is new in the inbox.
INSERT INTO "pool_chat" ("workspace_id", "listener_user_id", "created_at", "last_message_at", "listener_read_at", "email_shared_at")
SELECT "workspace_id", "user_id", min(least("commented_at", "contact_at")), coalesce(max("commented_at"), max("contact_at")), max("commented_at"), max("contact_at")
FROM "pool_reaction"
WHERE num_nonnulls("comment", "contact_at") > 0
GROUP BY "workspace_id", "user_id";--> statement-breakpoint
INSERT INTO "pool_message" ("id", "chat_id", "workspace_id", "from_artist", "entry_id", "body", "created_at")
SELECT "pool_reaction"."id", "pool_chat"."id", "pool_reaction"."workspace_id", false, "pool_reaction"."entry_id", "pool_reaction"."comment", "pool_reaction"."commented_at"
FROM "pool_reaction"
JOIN "pool_chat" ON "pool_chat"."workspace_id" = "pool_reaction"."workspace_id" AND "pool_chat"."listener_user_id" = "pool_reaction"."user_id"
WHERE "pool_reaction"."comment" IS NOT NULL;--> statement-breakpoint
-- Words that changed after the report stay: nobody reported these.
UPDATE "pool_report" SET "message_id" = "pool_reaction"."id"
FROM "pool_reaction"
WHERE "pool_report"."about_message" AND "pool_reaction"."entry_id" = "pool_report"."entry_id"
  AND "pool_reaction"."user_id" = "pool_report"."writer_user_id" AND "pool_reaction"."comment" = "pool_report"."message";--> statement-breakpoint
UPDATE "pool_report" SET "message_from_artist" = false, "entry_id" = null WHERE "about_message";--> statement-breakpoint
DELETE FROM "pool_reaction" WHERE num_nonnulls("liked_at", "would_play_at") = 0;--> statement-breakpoint
ALTER TABLE "pool_chat" ADD CONSTRAINT "pool_chat_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_chat" ADD CONSTRAINT "pool_chat_listener_user_id_listener_profile_user_id_fk" FOREIGN KEY ("listener_user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_chat_block" ADD CONSTRAINT "pool_chat_block_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_chat_block" ADD CONSTRAINT "pool_chat_block_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_inbox_email" ADD CONSTRAINT "pool_inbox_email_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_message" ADD CONSTRAINT "pool_message_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_message" ADD CONSTRAINT "pool_message_chat_fk" FOREIGN KEY ("workspace_id","chat_id") REFERENCES "public"."pool_chat"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_message" ADD CONSTRAINT "pool_message_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE SET NULL ("entry_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_notification" ADD CONSTRAINT "pool_notification_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_notification" ADD CONSTRAINT "pool_notification_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_notification" ADD CONSTRAINT "pool_notification_about_user_id_listener_profile_user_id_fk" FOREIGN KEY ("about_user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_notification" ADD CONSTRAINT "pool_notification_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pool_chat_listener_user_id_idx" ON "pool_chat" USING btree ("listener_user_id");--> statement-breakpoint
CREATE INDEX "pool_chat_block_user_id_idx" ON "pool_chat_block" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "pool_message_chat_id_created_at_idx" ON "pool_message" USING btree ("chat_id","created_at");--> statement-breakpoint
CREATE INDEX "pool_message_entry_id_idx" ON "pool_message" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "pool_notification_entry_id_idx" ON "pool_notification" USING btree ("entry_id");--> statement-breakpoint
ALTER TABLE "pool_report" ADD CONSTRAINT "pool_report_message_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."pool_message"("workspace_id","id") ON DELETE SET NULL ("message_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_report" ADD CONSTRAINT "pool_report_writer_user_id_user_id_fk" FOREIGN KEY ("writer_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pool_report_open_message_key" ON "pool_report" USING btree ("message_id") WHERE "pool_report"."decided_at" is null and "pool_report"."about_message";--> statement-breakpoint
CREATE INDEX "pool_report_message_id_idx" ON "pool_report" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "pool_report_writer_idx" ON "pool_report" USING btree ("writer_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pool_report_open_key" ON "pool_report" USING btree ("entry_id","reporter_user_id") WHERE "pool_report"."decided_at" is null and not "pool_report"."about_message";--> statement-breakpoint
ALTER TABLE "pool_reaction" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "pool_reaction" DROP COLUMN "contact_at";--> statement-breakpoint
ALTER TABLE "pool_reaction" DROP COLUMN "comment";--> statement-breakpoint
ALTER TABLE "pool_reaction" DROP COLUMN "commented_at";--> statement-breakpoint
ALTER TABLE "pool_reaction" DROP COLUMN "comment_removed_at";--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD CONSTRAINT "pool_reaction_not_empty_check" CHECK (num_nonnulls("pool_reaction"."liked_at", "pool_reaction"."would_play_at") > 0);--> statement-breakpoint
ALTER TABLE "pool_report" ADD CONSTRAINT "pool_report_about_check" CHECK ("pool_report"."about_message" = ("pool_report"."entry_id" is null));