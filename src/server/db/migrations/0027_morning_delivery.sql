ALTER TABLE "campaign" ADD COLUMN "deliver_in_morning" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "send_after" timestamp with time zone;