CREATE TABLE "track_release_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"url" text NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_release_link_track_id_position_key" UNIQUE("track_id","position"),
	CONSTRAINT "track_release_link_position_check" CHECK ("track_release_link"."position" between 1 and 4),
	CONSTRAINT "track_release_link_url_check" CHECK ("track_release_link"."url" ~ '^https://' and char_length("track_release_link"."url") <= 2000),
	CONSTRAINT "track_release_link_label_check" CHECK (char_length("track_release_link"."label") between 1 and 40)
);
--> statement-breakpoint
CREATE TABLE "release_click" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "release_click_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"workspace_id" uuid NOT NULL,
	"listen_link_id" uuid NOT NULL,
	"listen_session_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"store" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "release_click_listen_session_id_store_key" UNIQUE("listen_session_id","store"),
	CONSTRAINT "release_click_store_check" CHECK (char_length("release_click"."store") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "track" ADD COLUMN "release_day_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "track" ADD COLUMN "released_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "release_thanks" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "track_release_link" ADD CONSTRAINT "track_release_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_release_link" ADD CONSTRAINT "track_release_link_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_click" ADD CONSTRAINT "release_click_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_click" ADD CONSTRAINT "release_click_listen_link_fk" FOREIGN KEY ("workspace_id","listen_link_id") REFERENCES "public"."listen_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_click" ADD CONSTRAINT "release_click_listen_session_fk" FOREIGN KEY ("workspace_id","listen_session_id") REFERENCES "public"."listen_session"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_click" ADD CONSTRAINT "release_click_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "release_click_workspace_id_track_id_idx" ON "release_click" USING btree ("workspace_id","track_id");--> statement-breakpoint
CREATE INDEX "release_click_listen_link_id_idx" ON "release_click" USING btree ("listen_link_id");--> statement-breakpoint
ALTER TABLE "track" ADD CONSTRAINT "track_released_at_check" CHECK ("track"."released_at" is null or "track"."release_day_set_at" is not null);