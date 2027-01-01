ALTER TABLE "contact" ADD COLUMN "bell_since" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "push_preference" ADD COLUMN "bell_until" timestamp (3) with time zone;