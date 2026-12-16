ALTER TABLE "workspace" ALTER COLUMN "opt_out_line" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "workspace" ALTER COLUMN "opt_out_line" DROP NOT NULL;--> statement-breakpoint
-- The old built-in English default becomes "use the translated default".
-- Wording an artist wrote stays exactly as it is.
UPDATE "workspace" SET "opt_out_line" = NULL
WHERE "opt_out_line" = E'Not for you? Let me know here:\n{{unsubscribe_url}}';
