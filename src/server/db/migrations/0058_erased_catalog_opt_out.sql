ALTER TABLE "erased_address" ALTER COLUMN "listen_link_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "erased_address" ADD COLUMN "catalog_token_hash" text;--> statement-breakpoint
ALTER TABLE "erased_address" ADD CONSTRAINT "erased_address_catalog_token_hash_channel_value_hmac_key" UNIQUE("catalog_token_hash","channel","value_hmac");--> statement-breakpoint
ALTER TABLE "erased_address" ADD CONSTRAINT "erased_address_link_check" CHECK (("erased_address"."listen_link_id" is null) <> ("erased_address"."catalog_token_hash" is null));