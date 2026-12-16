ALTER TABLE "workspace" ADD COLUMN "opt_out_line" text DEFAULT 'Not for you? Let me know here:
{{unsubscribe_url}}' NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_account" ADD COLUMN "list_unsubscribe_header" boolean DEFAULT false NOT NULL;