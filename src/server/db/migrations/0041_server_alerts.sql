CREATE TYPE "public"."server_alert_kind" AS ENUM('backup', 'disk', 'sending', 'website');--> statement-breakpoint
CREATE TABLE "server_alert" (
	"kind" "server_alert_kind" PRIMARY KEY NOT NULL,
	"since" timestamp with time zone,
	"reported_at" timestamp with time zone,
	"fine_since" timestamp with time zone,
	"last_attempt_at" timestamp with time zone,
	"cleared_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "server_alerts" boolean DEFAULT true NOT NULL;