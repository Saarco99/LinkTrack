CREATE TABLE "listen_link_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"listen_link_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"message_id" uuid,
	"issued_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listen_link_token_token_hash_key" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "listen_link" DROP CONSTRAINT "listen_link_token_hash_key";--> statement-breakpoint
ALTER TABLE "workspace" ALTER COLUMN "opt_out_line" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "workspace" ALTER COLUMN "opt_out_line" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "listen_link_token" ADD CONSTRAINT "listen_link_token_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_link_token" ADD CONSTRAINT "listen_link_token_listen_link_fk" FOREIGN KEY ("workspace_id","listen_link_id") REFERENCES "public"."listen_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Only message_id is cleared when the message goes: the token stays valid.
ALTER TABLE "listen_link_token" ADD CONSTRAINT "listen_link_token_message_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."message"("workspace_id","id") ON DELETE SET NULL ("message_id") ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "listen_link_token_listen_link_id_idx" ON "listen_link_token" USING btree ("listen_link_id");--> statement-breakpoint
-- Keep every token already delivered working: each link's current token
-- becomes its first row. Older tokens were overwritten and cannot be restored.
INSERT INTO "listen_link_token" ("workspace_id", "listen_link_id", "token_hash", "issued_at")
SELECT "workspace_id", "id", "token_hash", coalesce("token_issued_at", "created_at")
FROM "listen_link"
WHERE "token_hash" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "listen_link" DROP COLUMN "token_hash";--> statement-breakpoint
-- The old built-in English default becomes "use the translated default".
-- Wording an artist wrote stays exactly as it is.
UPDATE "workspace" SET "opt_out_line" = NULL
WHERE "opt_out_line" = E'Not for you? Let me know here:\n{{unsubscribe_url}}';