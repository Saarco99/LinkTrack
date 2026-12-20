CREATE TABLE "release" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "release_workspace_id_id_key" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "release_track" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"release_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "release_track_release_id_track_id_key" UNIQUE("release_id","track_id"),
	CONSTRAINT "release_track_release_id_position_key" UNIQUE("release_id","position"),
	CONSTRAINT "release_track_position_check" CHECK ("release_track"."position" between 1 and 20)
);
--> statement-breakpoint
CREATE TABLE "listen_link_track" (
	"workspace_id" uuid NOT NULL,
	"listen_link_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"plays" integer DEFAULT 0 NOT NULL,
	"max_depth_percent" smallint DEFAULT 0 NOT NULL,
	"listened_ms" bigint DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"downloads" integer DEFAULT 0 NOT NULL,
	"will_play" "will_play",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listen_link_track_pkey" PRIMARY KEY("listen_link_id","track_id"),
	CONSTRAINT "listen_link_track_max_depth_percent_check" CHECK ("listen_link_track"."max_depth_percent" between 0 and 100),
	CONSTRAINT "listen_link_track_counters_check" CHECK ("listen_link_track"."plays" >= 0 and "listen_link_track"."downloads" >= 0 and "listen_link_track"."listened_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "listen_session_track" (
	"workspace_id" uuid NOT NULL,
	"listen_session_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"listened_ms" integer DEFAULT 0 NOT NULL,
	"heard" jsonb,
	CONSTRAINT "listen_session_track_pkey" PRIMARY KEY("listen_session_id","track_id"),
	CONSTRAINT "listen_session_track_listened_ms_check" CHECK ("listen_session_track"."listened_ms" >= 0)
);
--> statement-breakpoint
DROP INDEX "listen_event_once_per_session_key";--> statement-breakpoint
ALTER TABLE "campaign" ALTER COLUMN "track_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "release_id" uuid;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "favorite_track_id" uuid;--> statement-breakpoint
ALTER TABLE "listen_event" ADD COLUMN "track_id" uuid;--> statement-breakpoint
ALTER TABLE "release" ADD CONSTRAINT "release_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_track" ADD CONSTRAINT "release_track_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_track" ADD CONSTRAINT "release_track_release_fk" FOREIGN KEY ("workspace_id","release_id") REFERENCES "public"."release"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_track" ADD CONSTRAINT "release_track_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_link_track" ADD CONSTRAINT "listen_link_track_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_link_track" ADD CONSTRAINT "listen_link_track_listen_link_fk" FOREIGN KEY ("workspace_id","listen_link_id") REFERENCES "public"."listen_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_link_track" ADD CONSTRAINT "listen_link_track_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_session_track" ADD CONSTRAINT "listen_session_track_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_session_track" ADD CONSTRAINT "listen_session_track_listen_session_fk" FOREIGN KEY ("workspace_id","listen_session_id") REFERENCES "public"."listen_session"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_session_track" ADD CONSTRAINT "listen_session_track_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "release_workspace_id_archived_at_idx" ON "release" USING btree ("workspace_id","archived_at");--> statement-breakpoint
CREATE INDEX "release_track_workspace_id_track_id_idx" ON "release_track" USING btree ("workspace_id","track_id");--> statement-breakpoint
CREATE INDEX "listen_link_track_workspace_id_track_id_idx" ON "listen_link_track" USING btree ("workspace_id","track_id");--> statement-breakpoint
CREATE INDEX "listen_session_track_workspace_id_track_id_idx" ON "listen_session_track" USING btree ("workspace_id","track_id");--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_release_fk" FOREIGN KEY ("workspace_id","release_id") REFERENCES "public"."release"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_favorite_track_fk" FOREIGN KEY ("workspace_id","favorite_track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_event" ADD CONSTRAINT "listen_event_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaign_workspace_id_release_id_idx" ON "campaign" USING btree ("workspace_id","release_id");--> statement-breakpoint
CREATE UNIQUE INDEX "listen_event_once_per_session_track_key" ON "listen_event" USING btree ("listen_session_id","track_id","type") WHERE "listen_event"."type" not in ('download', 'feedback') and "listen_event"."track_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "listen_event_once_per_session_key" ON "listen_event" USING btree ("listen_session_id","type") WHERE "listen_event"."type" not in ('download', 'feedback') and "listen_event"."track_id" is null;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_subject_check" CHECK (num_nonnulls("campaign"."track_id", "campaign"."release_id") = 1);