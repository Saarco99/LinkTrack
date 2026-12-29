CREATE TABLE "pool_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"title" text NOT NULL,
	"genres" text[] NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"rights_confirmed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pool_entry_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "pool_entry_genres_check" CHECK (cardinality("pool_entry"."genres") between 1 and 3),
	CONSTRAINT "pool_entry_time_check" CHECK ("pool_entry"."ends_at" > "pool_entry"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "pool_listen" (
	"entry_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"bytes_served" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "pool_listen_entry_id_user_id_day_pk" PRIMARY KEY("entry_id","user_id","day")
);
--> statement-breakpoint
ALTER TABLE "pool_entry" ADD CONSTRAINT "pool_entry_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD CONSTRAINT "pool_entry_rights_confirmed_by_user_id_fk" FOREIGN KEY ("rights_confirmed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD CONSTRAINT "pool_entry_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD CONSTRAINT "pool_listen_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD CONSTRAINT "pool_listen_user_id_listener_profile_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD CONSTRAINT "pool_listen_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pool_entry_open_track_key" ON "pool_entry" USING btree ("track_id") WHERE "pool_entry"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "pool_entry_open_ends_at_idx" ON "pool_entry" USING btree ("ends_at") WHERE "pool_entry"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "pool_entry_track_id_idx" ON "pool_entry" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "pool_listen_entry_id_day_idx" ON "pool_listen" USING btree ("entry_id","day");--> statement-breakpoint
CREATE INDEX "pool_listen_user_id_day_idx" ON "pool_listen" USING btree ("user_id","day");