ALTER TYPE "public"."channel_account_type" ADD VALUE 'gmail_api';--> statement-breakpoint
ALTER TABLE "channel_account" ALTER COLUMN "smtp_host" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_account" ALTER COLUMN "smtp_port" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_account" ALTER COLUMN "smtp_security" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_account" ALTER COLUMN "smtp_username" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_account" ADD CONSTRAINT "channel_account_smtp_complete_check" CHECK ("channel_account"."type" <> 'smtp_imap' or num_nulls("channel_account"."smtp_host", "channel_account"."smtp_port", "channel_account"."smtp_security", "channel_account"."smtp_username") = 0);