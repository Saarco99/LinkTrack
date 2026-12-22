CREATE TYPE "public"."catalog_audience" AS ENUM('everyone', 'chosen');--> statement-breakpoint
CREATE TYPE "public"."catalog_download" AS ENUM('off', 'on', 'after_answer');--> statement-breakpoint
CREATE TABLE "catalog_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"token_hash" text,
	"token_encrypted" text,
	"token_issued_at" timestamp with time zone,
	"turned_off_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"last_visit_at" timestamp with time zone,
	"first_viewed_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone,
	"sessions" integer DEFAULT 0 NOT NULL,
	"plays" integer DEFAULT 0 NOT NULL,
	"downloads" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_link_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "catalog_link_contact_id_key" UNIQUE("contact_id"),
	CONSTRAINT "catalog_link_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "catalog_link_token_check" CHECK (("catalog_link"."token_hash" is null) = ("catalog_link"."token_encrypted" is null)),
	CONSTRAINT "catalog_link_counters_check" CHECK ("catalog_link"."sessions" >= 0 and "catalog_link"."plays" >= 0 and "catalog_link"."downloads" >= 0)
);
--> statement-breakpoint
CREATE TABLE "catalog" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"in_emails" boolean DEFAULT false NOT NULL,
	"audience" "catalog_audience" DEFAULT 'everyone' NOT NULL,
	"audience_lists" text[] DEFAULT '{}'::text[] NOT NULL,
	"audience_tiers" "contact_tier"[] DEFAULT '{}'::contact_tier[] NOT NULL,
	"words" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_words_check" CHECK (jsonb_typeof("catalog"."words") = 'object')
);
--> statement-breakpoint
CREATE TABLE "catalog_event" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "catalog_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"workspace_id" uuid NOT NULL,
	"catalog_session_id" uuid NOT NULL,
	"type" "listen_event_type" NOT NULL,
	"track_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog_link_track" (
	"workspace_id" uuid NOT NULL,
	"catalog_link_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"plays" integer DEFAULT 0 NOT NULL,
	"max_depth_percent" smallint DEFAULT 0 NOT NULL,
	"listened_ms" bigint DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"downloads" integer DEFAULT 0 NOT NULL,
	"will_play" "will_play",
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_link_track_pkey" PRIMARY KEY("catalog_link_id","track_id"),
	CONSTRAINT "catalog_link_track_max_depth_percent_check" CHECK ("catalog_link_track"."max_depth_percent" between 0 and 100),
	CONSTRAINT "catalog_link_track_counters_check" CHECK ("catalog_link_track"."plays" >= 0 and "catalog_link_track"."downloads" >= 0 and "catalog_link_track"."listened_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "catalog_session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"catalog_link_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ua_class" "ua_class" DEFAULT 'unknown' NOT NULL,
	"ip_hash" text,
	"listened_ms" integer DEFAULT 0 NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_session_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "catalog_session_listened_ms_check" CHECK ("catalog_session"."listened_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "catalog_session_track" (
	"workspace_id" uuid NOT NULL,
	"catalog_session_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"listened_ms" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "catalog_session_track_pkey" PRIMARY KEY("catalog_session_id","track_id"),
	CONSTRAINT "catalog_session_track_listened_ms_check" CHECK ("catalog_session_track"."listened_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "catalog_track" (
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"download" "catalog_download" DEFAULT 'off' NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_track_pkey" PRIMARY KEY("workspace_id","track_id"),
	CONSTRAINT "catalog_track_position_check" CHECK ("catalog_track"."position" >= 1)
);
--> statement-breakpoint
ALTER TABLE "download_mark" ALTER COLUMN "listen_link_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "email_buttons" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "download_mark" ADD COLUMN "catalog_link_id" uuid;--> statement-breakpoint
ALTER TABLE "catalog_link" ADD CONSTRAINT "catalog_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_link" ADD CONSTRAINT "catalog_link_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contact"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog" ADD CONSTRAINT "catalog_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_event" ADD CONSTRAINT "catalog_event_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_event" ADD CONSTRAINT "catalog_event_catalog_session_fk" FOREIGN KEY ("workspace_id","catalog_session_id") REFERENCES "public"."catalog_session"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_event" ADD CONSTRAINT "catalog_event_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_link_track" ADD CONSTRAINT "catalog_link_track_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_link_track" ADD CONSTRAINT "catalog_link_track_catalog_link_fk" FOREIGN KEY ("workspace_id","catalog_link_id") REFERENCES "public"."catalog_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_link_track" ADD CONSTRAINT "catalog_link_track_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_session" ADD CONSTRAINT "catalog_session_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_session" ADD CONSTRAINT "catalog_session_catalog_link_fk" FOREIGN KEY ("workspace_id","catalog_link_id") REFERENCES "public"."catalog_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_session_track" ADD CONSTRAINT "catalog_session_track_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_session_track" ADD CONSTRAINT "catalog_session_track_catalog_session_fk" FOREIGN KEY ("workspace_id","catalog_session_id") REFERENCES "public"."catalog_session"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_session_track" ADD CONSTRAINT "catalog_session_track_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_track" ADD CONSTRAINT "catalog_track_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_track" ADD CONSTRAINT "catalog_track_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_event_once_per_session_key" ON "catalog_event" USING btree ("catalog_session_id","type") WHERE "catalog_event"."type" not in ('download', 'feedback') and "catalog_event"."track_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_event_once_per_session_track_key" ON "catalog_event" USING btree ("catalog_session_id","track_id","type") WHERE "catalog_event"."type" not in ('download', 'feedback') and "catalog_event"."track_id" is not null;--> statement-breakpoint
CREATE INDEX "catalog_event_catalog_session_id_created_at_idx" ON "catalog_event" USING btree ("catalog_session_id","created_at");--> statement-breakpoint
CREATE INDEX "catalog_link_track_workspace_id_track_id_idx" ON "catalog_link_track" USING btree ("workspace_id","track_id");--> statement-breakpoint
CREATE INDEX "catalog_session_catalog_link_id_started_at_idx" ON "catalog_session" USING btree ("catalog_link_id","started_at");--> statement-breakpoint
ALTER TABLE "download_mark" ADD CONSTRAINT "download_mark_catalog_link_fk" FOREIGN KEY ("workspace_id","catalog_link_id") REFERENCES "public"."catalog_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "download_mark" ADD CONSTRAINT "download_mark_catalog_link_id_track_id_key" UNIQUE("catalog_link_id","track_id");--> statement-breakpoint
ALTER TABLE "download_mark" ADD CONSTRAINT "download_mark_owner_check" CHECK (("download_mark"."listen_link_id" is null) <> ("download_mark"."catalog_link_id" is null));