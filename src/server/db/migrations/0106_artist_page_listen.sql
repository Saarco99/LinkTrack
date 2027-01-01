ALTER TYPE "public"."artist_page_part_kind" ADD VALUE 'listen';--> statement-breakpoint
ALTER TABLE "artist_page_day" DROP CONSTRAINT "artist_page_day_visitors_check";--> statement-breakpoint
ALTER TABLE "artist_page_day" ALTER COLUMN "visitors" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "artist_page_day" ADD COLUMN "plays" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "artist_page_day" ADD COLUMN "sound_bytes" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "artist_page_day" ADD CONSTRAINT "artist_page_day_numbers_check" CHECK ("artist_page_day"."visitors" >= 0 and "artist_page_day"."plays" >= 0 and "artist_page_day"."sound_bytes" >= 0);