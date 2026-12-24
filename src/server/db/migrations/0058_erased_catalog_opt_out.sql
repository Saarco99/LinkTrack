CREATE TABLE "catalog_former_token" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "erased_address" ALTER COLUMN "listen_link_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erased_address" ADD COLUMN "catalog_token_hash" text;--> statement-breakpoint
ALTER TABLE "catalog_former_token" ADD CONSTRAINT "catalog_former_token_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_former_token" ADD CONSTRAINT "catalog_former_token_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contact"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_former_token_workspace_id_contact_id_idx" ON "catalog_former_token" USING btree ("workspace_id","contact_id");--> statement-breakpoint
ALTER TABLE "erased_address" ADD CONSTRAINT "erased_address_catalog_token_hash_channel_value_hmac_key" UNIQUE("catalog_token_hash","channel","value_hmac");--> statement-breakpoint
ALTER TABLE "erased_address" ADD CONSTRAINT "erased_address_link_check" CHECK (("erased_address"."listen_link_id" is null) <> ("erased_address"."catalog_token_hash" is null));