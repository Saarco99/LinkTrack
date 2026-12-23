ALTER TABLE "release_click" DROP CONSTRAINT "release_click_listen_session_id_store_key";--> statement-breakpoint
ALTER TABLE "release_click" ADD COLUMN "url" text;--> statement-breakpoint
CREATE UNIQUE INDEX "release_click_listen_session_id_url_key" ON "release_click" USING btree ("listen_session_id","url") WHERE "release_click"."url" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "release_click_listen_session_id_store_key" ON "release_click" USING btree ("listen_session_id","store") WHERE "release_click"."url" is null;--> statement-breakpoint
ALTER TABLE "release_click" ADD CONSTRAINT "release_click_url_check" CHECK (char_length("release_click"."url") between 1 and 2000);