CREATE TABLE "account_email_limit" (
	"recipient_hash" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "account_email_limit_window_start_idx" ON "account_email_limit" USING btree ("window_start");