CREATE TYPE "public"."soundcloud_check_problem" AS ENUM('rate_limited', 'unreachable', 'refused', 'too_long');--> statement-breakpoint
CREATE TYPE "public"."soundcloud_check_state" AS ENUM('queued', 'running', 'done', 'failed');--> statement-breakpoint
CREATE TYPE "public"."soundcloud_connection_status" AS ENUM('connected', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."soundcloud_signal_kind" AS ENUM('follows', 'liked', 'reposted', 'commented');--> statement-breakpoint
CREATE TYPE "public"."soundcloud_track_state" AS ENUM('ok', 'gone', 'not_yours');--> statement-breakpoint
CREATE TABLE "soundcloud_check" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"state" "soundcloud_check_state" DEFAULT 'queued' NOT NULL,
	"problem" "soundcloud_check_problem",
	"requested_at" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"followers" integer,
	CONSTRAINT "soundcloud_check_workspace_id_key" UNIQUE("workspace_id"),
	CONSTRAINT "soundcloud_check_workspace_id_id_key" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "soundcloud_connection" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"status" "soundcloud_connection_status" DEFAULT 'connected' NOT NULL,
	"account_urn" text,
	"username" text,
	"profile_url" text,
	"tokens_encrypted" text,
	"access_expires_at" timestamp with time zone,
	"check_requested_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "soundcloud_connection_complete_check" CHECK (num_nulls("soundcloud_connection"."account_urn", "soundcloud_connection"."username", "soundcloud_connection"."profile_url", "soundcloud_connection"."tokens_encrypted", "soundcloud_connection"."access_expires_at") = case when "soundcloud_connection"."status" = 'connected' then 0 else 5 end)
);
--> statement-breakpoint
CREATE TABLE "soundcloud_signal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"track_id" uuid,
	"kind" "soundcloud_signal_kind" NOT NULL,
	CONSTRAINT "soundcloud_signal_fact_key" UNIQUE NULLS NOT DISTINCT("check_id","contact_id","track_id","kind"),
	CONSTRAINT "soundcloud_signal_track_check" CHECK (("soundcloud_signal"."kind" = 'follows') = ("soundcloud_signal"."track_id" is null))
);
--> statement-breakpoint
CREATE TABLE "soundcloud_track_result" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"state" "soundcloud_track_state" NOT NULL,
	"likes" integer,
	"reposts" integer,
	"comments" integer,
	"source_url" text,
	CONSTRAINT "soundcloud_track_result_check_id_track_id_key" UNIQUE("check_id","track_id")
);
--> statement-breakpoint
ALTER TABLE "soundcloud_check" ADD CONSTRAINT "soundcloud_check_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_check" ADD CONSTRAINT "soundcloud_check_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_check" ADD CONSTRAINT "soundcloud_check_connection_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."soundcloud_connection"("workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_connection" ADD CONSTRAINT "soundcloud_connection_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_signal" ADD CONSTRAINT "soundcloud_signal_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_signal" ADD CONSTRAINT "soundcloud_signal_check_fk" FOREIGN KEY ("workspace_id","check_id") REFERENCES "public"."soundcloud_check"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_signal" ADD CONSTRAINT "soundcloud_signal_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contact"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_signal" ADD CONSTRAINT "soundcloud_signal_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_track_result" ADD CONSTRAINT "soundcloud_track_result_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_track_result" ADD CONSTRAINT "soundcloud_track_result_check_fk" FOREIGN KEY ("workspace_id","check_id") REFERENCES "public"."soundcloud_check"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "soundcloud_track_result" ADD CONSTRAINT "soundcloud_track_result_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "soundcloud_check_session_id_idx" ON "soundcloud_check" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "soundcloud_check_state_requested_at_idx" ON "soundcloud_check" USING btree ("state","requested_at");--> statement-breakpoint
CREATE INDEX "soundcloud_signal_contact_id_idx" ON "soundcloud_signal" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "soundcloud_signal_track_id_idx" ON "soundcloud_signal" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "soundcloud_track_result_track_id_idx" ON "soundcloud_track_result" USING btree ("track_id");