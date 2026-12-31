ALTER TABLE "listener_profile" ADD COLUMN "promise_version" smallint;--> statement-breakpoint
ALTER TABLE "listener_profile" ADD COLUMN "promised_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD COLUMN "full_bytes" bigint DEFAULT 0 NOT NULL;