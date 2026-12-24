CREATE TABLE "erased_address_key" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"key_encrypted" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "erased_address" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"listen_link_id" uuid NOT NULL,
	"channel" "suppression_channel" NOT NULL,
	"value_hmac" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "erased_address_listen_link_id_channel_value_hmac_key" UNIQUE("listen_link_id","channel","value_hmac")
);
--> statement-breakpoint
ALTER TABLE "suppression" ALTER COLUMN "value_encrypted" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erased_address_key" ADD CONSTRAINT "erased_address_key_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erased_address" ADD CONSTRAINT "erased_address_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "erased_address" ADD CONSTRAINT "erased_address_listen_link_fk" FOREIGN KEY ("workspace_id","listen_link_id") REFERENCES "public"."listen_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "erased_address_workspace_id_value_hmac_idx" ON "erased_address" USING btree ("workspace_id","value_hmac");