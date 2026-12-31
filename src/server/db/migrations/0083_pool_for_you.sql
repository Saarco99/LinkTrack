ALTER TABLE "listener_profile" ADD COLUMN "feed_learns" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD COLUMN "shown" boolean DEFAULT false NOT NULL;