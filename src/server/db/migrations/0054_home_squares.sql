ALTER TABLE "member_preference" ADD COLUMN "home_squares" text[];--> statement-breakpoint
ALTER TABLE "member_preference" ADD COLUMN "home_period" text;--> statement-breakpoint
ALTER TABLE "member_preference" ADD COLUMN "home_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "member_preference" ADD COLUMN "home_from" date;--> statement-breakpoint
ALTER TABLE "member_preference" ADD COLUMN "home_to" date;--> statement-breakpoint
ALTER TABLE "member_preference" ADD CONSTRAINT "member_preference_home_squares_check" CHECK (coalesce(cardinality("member_preference"."home_squares"), 0) <= 32);--> statement-breakpoint
ALTER TABLE "member_preference" ADD CONSTRAINT "member_preference_home_dates_check" CHECK ("member_preference"."home_from" <= "member_preference"."home_to");--> statement-breakpoint
-- Everyone who has an account keeps the four squares they know; new members get
-- the new defaults (null).
INSERT INTO "member_preference" ("workspace_id", "user_id", "home_squares")
SELECT "workspace_id", "user_id", ARRAY['tracks', 'contacts', 'awaiting', 'played']
FROM "workspace_member"
ON CONFLICT ("workspace_id", "user_id") DO UPDATE SET "home_squares" = EXCLUDED."home_squares";
