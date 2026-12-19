ALTER TABLE "campaign" ALTER COLUMN "deliver_in_morning" SET DEFAULT false;--> statement-breakpoint
-- 0027 turned it on for every campaign; nobody chose that, so it starts off.
UPDATE "campaign" SET "deliver_in_morning" = false;
