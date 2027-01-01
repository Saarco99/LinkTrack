CREATE TABLE "private_pool_like" (
	"pool_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"liked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "private_pool_like_pool_id_track_id_user_id_pk" PRIMARY KEY("pool_id","track_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "private_pool_listen" (
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"bytes_served" bigint DEFAULT 0 NOT NULL,
	"listened_ms" integer DEFAULT 0 NOT NULL,
	"played" boolean DEFAULT false NOT NULL,
	"depth" smallint DEFAULT 0 NOT NULL,
	"heard_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "private_pool_listen_track_id_user_id_day_pk" PRIMARY KEY("track_id","user_id","day"),
	CONSTRAINT "private_pool_listen_numbers_check" CHECK ("private_pool_listen"."bytes_served" >= 0 and "private_pool_listen"."listened_ms" >= 0 and "private_pool_listen"."depth" between 0 and 100),
	CONSTRAINT "private_pool_listen_played_check" CHECK (not "private_pool_listen"."played" or "private_pool_listen"."heard_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "private_pool_like" ADD CONSTRAINT "private_pool_like_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_like" ADD CONSTRAINT "private_pool_like_track_fk" FOREIGN KEY ("pool_id","track_id") REFERENCES "public"."private_pool_track"("pool_id","track_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_like" ADD CONSTRAINT "private_pool_like_member_fk" FOREIGN KEY ("pool_id","user_id") REFERENCES "public"."private_pool_member"("pool_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_listen" ADD CONSTRAINT "private_pool_listen_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_listen" ADD CONSTRAINT "private_pool_listen_user_id_listener_profile_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_listen" ADD CONSTRAINT "private_pool_listen_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "private_pool_like_pool_id_user_id_idx" ON "private_pool_like" USING btree ("pool_id","user_id");--> statement-breakpoint
CREATE INDEX "private_pool_listen_workspace_id_track_id_idx" ON "private_pool_listen" USING btree ("workspace_id","track_id");--> statement-breakpoint
CREATE INDEX "private_pool_listen_user_id_day_idx" ON "private_pool_listen" USING btree ("user_id","day");