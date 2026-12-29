CREATE TABLE "pool_reaction" (
	"entry_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"liked_at" timestamp with time zone,
	"would_play_at" timestamp with time zone,
	CONSTRAINT "pool_reaction_entry_id_user_id_pk" PRIMARY KEY("entry_id","user_id"),
	CONSTRAINT "pool_reaction_pressed_check" CHECK ("pool_reaction"."liked_at" is not null or "pool_reaction"."would_play_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "gone_listeners" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "gone_plays" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "gone_heard_most" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "gone_likes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "gone_would_play" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD COLUMN "listened_ms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD COLUMN "played" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD COLUMN "depth" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD CONSTRAINT "pool_reaction_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD CONSTRAINT "pool_reaction_user_id_listener_profile_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_reaction" ADD CONSTRAINT "pool_reaction_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pool_reaction_user_id_idx" ON "pool_reaction" USING btree ("user_id");