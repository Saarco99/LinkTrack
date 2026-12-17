ALTER TYPE "public"."listen_event_type" ADD VALUE 'soundcloud_open';--> statement-breakpoint
DROP INDEX "listen_event_once_per_session_key";--> statement-breakpoint
ALTER TABLE "listen_link" ADD COLUMN "soundcloud_opened_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "listen_event_once_per_session_key" ON "listen_event" USING btree ("listen_session_id","type") WHERE "listen_event"."type" not in ('download', 'feedback');