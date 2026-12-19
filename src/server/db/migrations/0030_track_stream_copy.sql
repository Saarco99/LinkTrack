ALTER TABLE "track_audio" ADD COLUMN "stream_key" text;--> statement-breakpoint
ALTER TABLE "track_audio" ADD COLUMN "stream_size_bytes" integer;--> statement-breakpoint
ALTER TABLE "track_audio" ADD COLUMN "stream_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "track_audio" ADD CONSTRAINT "track_audio_stream_key_key" UNIQUE("stream_key");--> statement-breakpoint
ALTER TABLE "track_audio" ADD CONSTRAINT "track_audio_stream_check" CHECK (("track_audio"."stream_key" is null) = ("track_audio"."stream_size_bytes" is null) and ("track_audio"."stream_size_bytes" is null or "track_audio"."stream_size_bytes" > 0));