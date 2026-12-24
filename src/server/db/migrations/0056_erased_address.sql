CREATE TABLE "erased_address_key" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"key_encrypted" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "erased_address" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"listen_link_id" uuid NOT NULL,
	"channel" "suppression_channel" NOT NULL,
	"value_hmac" text NOT NULL,
	CONSTRAINT "erased_address_listen_link_id_channel_value_hmac_key" UNIQUE("listen_link_id","channel","value_hmac")
);
--> statement-breakpoint
ALTER TABLE "suppression" ALTER COLUMN "value_encrypted" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "opened_addresses" text[];--> statement-breakpoint
ALTER TABLE "erased_address_key" ADD CONSTRAINT "erased_address_key_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erased_address" ADD CONSTRAINT "erased_address_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erased_address" ADD CONSTRAINT "erased_address_listen_link_fk" FOREIGN KEY ("workspace_id","listen_link_id") REFERENCES "public"."listen_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "erased_address_workspace_id_value_hmac_idx" ON "erased_address" USING btree ("workspace_id","value_hmac");--> statement-breakpoint
-- Messages copied before this column: nothing says which profile was opened,
-- so both the one written on the message and the contact's current one count.
-- Compared as text: a channel added in this same run cannot be used yet.
UPDATE "message" SET "opened_addresses" = array_remove(ARRAY[
	"message"."to_address",
	CASE "campaign_recipient"."channel"::text
		WHEN 'soundcloud' THEN "contact"."soundcloud_url"
		WHEN 'trackstack' THEN "contact"."trackstack_inbox_url"
		WHEN 'instagram' THEN "contact"."instagram_handle"
	END
], NULL)
FROM "campaign_recipient"
LEFT JOIN "contact" ON "contact"."id" = "campaign_recipient"."contact_id"
WHERE "campaign_recipient"."id" = "message"."campaign_recipient_id"
	AND "campaign_recipient"."channel"::text <> 'email'
	AND "message"."to_address" IS NOT NULL
	AND ("message"."state" = 'sent'
		OR EXISTS (SELECT 1 FROM "listen_link_token" WHERE "listen_link_token"."message_id" = "message"."id"));
