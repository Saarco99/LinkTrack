CREATE TYPE "public"."asset_check_result" AS ENUM('ok', 'not_audio', 'unreachable');--> statement-breakpoint
CREATE TYPE "public"."track_asset_kind" AS ENUM('soundcloud_secret', 'soundcloud_public', 'dropbox');--> statement-breakpoint
CREATE TYPE "public"."track_asset_purpose" AS ENUM('stream', 'download');--> statement-breakpoint
CREATE TYPE "public"."track_status" AS ENUM('unreleased', 'scheduled', 'released');--> statement-breakpoint
CREATE TYPE "public"."contact_role" AS ENUM('dj', 'producer', 'label', 'press', 'other');--> statement-breakpoint
CREATE TYPE "public"."contact_tier" AS ENUM('A', 'B', 'C');--> statement-breakpoint
CREATE TYPE "public"."delivery_channel" AS ENUM('email', 'soundcloud', 'trackstack');--> statement-breakpoint
CREATE TYPE "public"."suppression_channel" AS ENUM('email', 'soundcloud', 'trackstack', 'instagram');--> statement-breakpoint
CREATE TYPE "public"."suppression_source" AS ENUM('unsubscribe_link', 'listening_page', 'manual', 'bounce', 'complaint');--> statement-breakpoint
CREATE TYPE "public"."channel_account_status" AS ENUM('active', 'paused', 'error');--> statement-breakpoint
CREATE TYPE "public"."channel_account_type" AS ENUM('smtp_imap');--> statement-breakpoint
CREATE TYPE "public"."connection_security" AS ENUM('tls', 'starttls');--> statement-breakpoint
CREATE TYPE "public"."campaign_status" AS ENUM('draft', 'active', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."message_kind" AS ENUM('initial');--> statement-breakpoint
CREATE TYPE "public"."message_state" AS ENUM('draft', 'approved', 'queued', 'sending', 'sent', 'failed', 'cancelled', 'awaiting_manual');--> statement-breakpoint
CREATE TYPE "public"."reply_source" AS ENUM('imap', 'manual');--> statement-breakpoint
CREATE TYPE "public"."transition_actor" AS ENUM('user', 'worker', 'system');--> statement-breakpoint
CREATE TYPE "public"."listen_event_type" AS ENUM('page_view', 'play_start', 'progress_25', 'progress_50', 'progress_75', 'complete', 'download', 'feedback');--> statement-breakpoint
CREATE TYPE "public"."ua_class" AS ENUM('desktop', 'mobile', 'tablet', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."will_play" AS ENUM('yes', 'maybe', 'no');--> statement-breakpoint
CREATE TYPE "public"."audit_actor" AS ENUM('user', 'system', 'recipient');--> statement-breakpoint
CREATE TABLE "artist_profile" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"bio" text,
	"links" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"signature" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "track" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"version" text,
	"artist_display" text,
	"bpm" integer,
	"musical_key" text,
	"genre" text,
	"artwork_url" text,
	"status" "track_status" DEFAULT 'unreleased' NOT NULL,
	"release_date" date,
	"duration_seconds" integer,
	"highlight_seconds" integer,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "track_bpm_check" CHECK ("track"."bpm" between 40 and 250),
	CONSTRAINT "track_duration_seconds_check" CHECK ("track"."duration_seconds" > 0),
	CONSTRAINT "track_highlight_seconds_check" CHECK ("track"."highlight_seconds" >= 0)
);
--> statement-breakpoint
CREATE TABLE "track_asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"kind" "track_asset_kind" NOT NULL,
	"purpose" "track_asset_purpose" NOT NULL,
	"url_encrypted" text NOT NULL,
	"url_display" text NOT NULL,
	"soundcloud_track_id" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_check_result" "asset_check_result",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"alias" text,
	"role" "contact_role" DEFAULT 'other' NOT NULL,
	"email" text,
	"email_normalized" text,
	"soundcloud_url" text,
	"soundcloud_url_normalized" text,
	"trackstack_inbox_url" text,
	"instagram_handle" text,
	"country" text,
	"timezone" text,
	"genres" text[] DEFAULT '{}'::text[] NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"tier" "contact_tier",
	"preferred_channel" "delivery_channel",
	"label_demo_policy" text,
	"notes" text,
	"do_not_contact" boolean DEFAULT false NOT NULL,
	"last_contacted_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "contact_workspace_id_email_normalized_key" UNIQUE("workspace_id","email_normalized"),
	CONSTRAINT "contact_workspace_id_soundcloud_url_normalized_key" UNIQUE("workspace_id","soundcloud_url_normalized"),
	CONSTRAINT "contact_email_normalized_check" CHECK (("contact"."email" is null) = ("contact"."email_normalized" is null)),
	CONSTRAINT "contact_soundcloud_url_normalized_check" CHECK (("contact"."soundcloud_url" is null) = ("contact"."soundcloud_url_normalized" is null)),
	CONSTRAINT "contact_country_check" CHECK ("contact"."country" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "suppression" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"channel" "suppression_channel" NOT NULL,
	"value_encrypted" text NOT NULL,
	"value_hmac" text NOT NULL,
	"source" "suppression_source" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppression_workspace_id_channel_value_hmac_key" UNIQUE("workspace_id","channel","value_hmac")
);
--> statement-breakpoint
CREATE TABLE "channel_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" "channel_account_type" DEFAULT 'smtp_imap' NOT NULL,
	"label" text NOT NULL,
	"from_name" text NOT NULL,
	"from_email" text NOT NULL,
	"smtp_host" text NOT NULL,
	"smtp_port" integer NOT NULL,
	"smtp_security" "connection_security" NOT NULL,
	"smtp_username" text NOT NULL,
	"imap_host" text,
	"imap_port" integer,
	"imap_security" "connection_security",
	"imap_username" text,
	"imap_mailbox" text,
	"credentials_encrypted" text NOT NULL,
	"daily_cap" integer DEFAULT 50 NOT NULL,
	"pace_min_seconds" integer DEFAULT 30 NOT NULL,
	"pace_max_seconds" integer DEFAULT 90 NOT NULL,
	"next_send_at" timestamp with time zone,
	"imap_uid_validity" bigint,
	"imap_last_uid" bigint,
	"imap_last_synced_at" timestamp with time zone,
	"status" "channel_account_status" DEFAULT 'active' NOT NULL,
	"last_error" text,
	"last_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_account_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "channel_account_smtp_port_check" CHECK ("channel_account"."smtp_port" between 1 and 65535),
	CONSTRAINT "channel_account_imap_port_check" CHECK ("channel_account"."imap_port" between 1 and 65535),
	CONSTRAINT "channel_account_daily_cap_check" CHECK ("channel_account"."daily_cap" between 1 and 2000),
	CONSTRAINT "channel_account_pace_check" CHECK ("channel_account"."pace_min_seconds" >= 0 and "channel_account"."pace_max_seconds" >= "channel_account"."pace_min_seconds"),
	CONSTRAINT "channel_account_imap_complete_check" CHECK (num_nulls("channel_account"."imap_host", "channel_account"."imap_port", "channel_account"."imap_security", "channel_account"."imap_username") in (0, 4))
);
--> statement-breakpoint
CREATE TABLE "campaign" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"name" text NOT NULL,
	"channel_account_id" uuid,
	"subject_template" text,
	"body_template" text DEFAULT '' NOT NULL,
	"link_expiry_days" integer NOT NULL,
	"allow_download" boolean DEFAULT false NOT NULL,
	"status" "campaign_status" DEFAULT 'draft' NOT NULL,
	"created_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "campaign_link_expiry_days_check" CHECK ("campaign"."link_expiry_days" between 1 and 365)
);
--> statement-breakpoint
CREATE TABLE "campaign_recipient" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"contact_id" uuid,
	"channel" "delivery_channel" NOT NULL,
	"display_name_snapshot" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_recipient_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "campaign_recipient_campaign_id_contact_id_key" UNIQUE("campaign_id","contact_id")
);
--> statement-breakpoint
CREATE TABLE "message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"campaign_recipient_id" uuid NOT NULL,
	"kind" "message_kind" DEFAULT 'initial' NOT NULL,
	"channel_account_id" uuid,
	"to_address" text,
	"subject" text,
	"body" text,
	"state" "message_state" DEFAULT 'draft' NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"queued_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error_code" text,
	"error_message" text,
	"smtp_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "message_campaign_recipient_id_kind_key" UNIQUE("campaign_recipient_id","kind"),
	CONSTRAINT "message_attempts_check" CHECK ("message"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "message_transition" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"from_state" "message_state",
	"to_state" "message_state" NOT NULL,
	"actor_kind" "transition_actor" NOT NULL,
	"actor_user_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reply" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"source" "reply_source" NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"snippet" text,
	"reply_message_id" text,
	"imap_uid" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reply_workspace_id_reply_message_id_key" UNIQUE("workspace_id","reply_message_id"),
	CONSTRAINT "reply_snippet_length_check" CHECK (char_length("reply"."snippet") <= 280)
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"listen_link_id" uuid NOT NULL,
	"rating" smallint,
	"will_play" "will_play",
	"preferred_version" text,
	"comment" text,
	"public_credit" boolean DEFAULT false NOT NULL,
	"credit_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_listen_link_id_key" UNIQUE("listen_link_id"),
	CONSTRAINT "feedback_rating_check" CHECK ("feedback"."rating" between 1 and 5),
	CONSTRAINT "feedback_comment_length_check" CHECK (char_length("feedback"."comment") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "listen_event" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "listen_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"workspace_id" uuid NOT NULL,
	"listen_session_id" uuid NOT NULL,
	"type" "listen_event_type" NOT NULL,
	"position_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listen_event_position_ms_check" CHECK ("listen_event"."position_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "listen_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"campaign_recipient_id" uuid NOT NULL,
	"token_hash" text,
	"token_issued_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"allow_download" boolean DEFAULT false NOT NULL,
	"first_viewed_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone,
	"sessions" integer DEFAULT 0 NOT NULL,
	"plays" integer DEFAULT 0 NOT NULL,
	"max_depth_percent" smallint DEFAULT 0 NOT NULL,
	"listened_ms" bigint DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"downloads" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listen_link_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "listen_link_campaign_recipient_id_key" UNIQUE("campaign_recipient_id"),
	CONSTRAINT "listen_link_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "listen_link_max_depth_percent_check" CHECK ("listen_link"."max_depth_percent" between 0 and 100),
	CONSTRAINT "listen_link_counters_check" CHECK ("listen_link"."sessions" >= 0 and "listen_link"."plays" >= 0 and "listen_link"."downloads" >= 0 and "listen_link"."listened_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "listen_session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"listen_link_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ua_class" "ua_class" DEFAULT 'unknown' NOT NULL,
	"ip_hash" text,
	"listened_ms" integer DEFAULT 0 NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listen_session_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "listen_session_listened_ms_check" CHECK ("listen_session"."listened_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"actor_kind" "audit_actor" NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"entity" text,
	"entity_id" text,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "timezone" text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "default_link_expiry_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "raw_event_retention_days" integer DEFAULT 180 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "privacy_notice" text;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "mailing_address" text;--> statement-breakpoint
ALTER TABLE "artist_profile" ADD CONSTRAINT "artist_profile_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track" ADD CONSTRAINT "track_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_asset" ADD CONSTRAINT "track_asset_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_asset" ADD CONSTRAINT "track_asset_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression" ADD CONSTRAINT "suppression_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_account" ADD CONSTRAINT "channel_account_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_channel_account_fk" FOREIGN KEY ("workspace_id","channel_account_id") REFERENCES "public"."channel_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD CONSTRAINT "campaign_recipient_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD CONSTRAINT "campaign_recipient_campaign_fk" FOREIGN KEY ("workspace_id","campaign_id") REFERENCES "public"."campaign"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD CONSTRAINT "campaign_recipient_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contact"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_campaign_recipient_fk" FOREIGN KEY ("workspace_id","campaign_recipient_id") REFERENCES "public"."campaign_recipient"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_channel_account_fk" FOREIGN KEY ("workspace_id","channel_account_id") REFERENCES "public"."channel_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_transition" ADD CONSTRAINT "message_transition_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_transition" ADD CONSTRAINT "message_transition_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_transition" ADD CONSTRAINT "message_transition_message_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."message"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply" ADD CONSTRAINT "reply_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply" ADD CONSTRAINT "reply_message_fk" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."message"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_listen_link_fk" FOREIGN KEY ("workspace_id","listen_link_id") REFERENCES "public"."listen_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_event" ADD CONSTRAINT "listen_event_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_event" ADD CONSTRAINT "listen_event_listen_session_fk" FOREIGN KEY ("workspace_id","listen_session_id") REFERENCES "public"."listen_session"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_link" ADD CONSTRAINT "listen_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_link" ADD CONSTRAINT "listen_link_campaign_recipient_fk" FOREIGN KEY ("workspace_id","campaign_recipient_id") REFERENCES "public"."campaign_recipient"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_session" ADD CONSTRAINT "listen_session_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_session" ADD CONSTRAINT "listen_session_listen_link_fk" FOREIGN KEY ("workspace_id","listen_link_id") REFERENCES "public"."listen_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "track_workspace_id_archived_at_idx" ON "track" USING btree ("workspace_id","archived_at");--> statement-breakpoint
CREATE INDEX "track_asset_track_id_idx" ON "track_asset" USING btree ("track_id");--> statement-breakpoint
CREATE UNIQUE INDEX "track_asset_primary_stream_key" ON "track_asset" USING btree ("track_id") WHERE "track_asset"."is_primary" and "track_asset"."purpose" = 'stream';--> statement-breakpoint
CREATE INDEX "contact_workspace_id_archived_at_idx" ON "contact" USING btree ("workspace_id","archived_at");--> statement-breakpoint
CREATE INDEX "contact_tags_idx" ON "contact" USING gin ("tags");--> statement-breakpoint
CREATE INDEX "campaign_workspace_id_archived_at_idx" ON "campaign" USING btree ("workspace_id","archived_at");--> statement-breakpoint
CREATE INDEX "campaign_recipient_workspace_id_campaign_id_idx" ON "campaign_recipient" USING btree ("workspace_id","campaign_id");--> statement-breakpoint
CREATE INDEX "campaign_recipient_contact_id_idx" ON "campaign_recipient" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "message_workspace_id_state_idx" ON "message" USING btree ("workspace_id","state");--> statement-breakpoint
CREATE INDEX "message_channel_account_id_sent_at_idx" ON "message" USING btree ("channel_account_id","sent_at");--> statement-breakpoint
CREATE INDEX "message_smtp_message_id_idx" ON "message" USING btree ("smtp_message_id");--> statement-breakpoint
CREATE INDEX "message_transition_message_id_created_at_idx" ON "message_transition" USING btree ("message_id","created_at");--> statement-breakpoint
CREATE INDEX "reply_message_id_received_at_idx" ON "reply" USING btree ("message_id","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "listen_event_once_per_session_key" ON "listen_event" USING btree ("listen_session_id","type") WHERE "listen_event"."type" in ('page_view', 'play_start', 'progress_25', 'progress_50', 'progress_75', 'complete');--> statement-breakpoint
CREATE INDEX "listen_event_listen_session_id_created_at_idx" ON "listen_event" USING btree ("listen_session_id","created_at");--> statement-breakpoint
CREATE INDEX "listen_session_listen_link_id_started_at_idx" ON "listen_session" USING btree ("listen_link_id","started_at");--> statement-breakpoint
CREATE INDEX "listen_session_workspace_id_started_at_idx" ON "listen_session" USING btree ("workspace_id","started_at");--> statement-breakpoint
CREATE INDEX "audit_log_workspace_id_created_at_idx" ON "audit_log" USING btree ("workspace_id","created_at");--> statement-breakpoint
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_link_expiry_days_check" CHECK ("workspace"."default_link_expiry_days" between 1 and 365);--> statement-breakpoint
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_raw_event_retention_days_check" CHECK ("workspace"."raw_event_retention_days" between 1 and 3650);