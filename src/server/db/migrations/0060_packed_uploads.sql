ALTER TABLE "track_audio" ADD COLUMN "packed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "track_audio" ADD COLUMN "packed_size_bytes" integer;--> statement-breakpoint
ALTER TABLE "track_audio" ADD COLUMN "original_removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "track_audio" ADD COLUMN "pack_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "track_audio" ADD CONSTRAINT "track_audio_packed_check" CHECK (("track_audio"."packed_at" is null) = ("track_audio"."packed_size_bytes" is null) and ("track_audio"."original_removed_at" is null or "track_audio"."packed_at" is not null));