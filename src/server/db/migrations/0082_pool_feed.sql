CREATE TABLE "pool_hidden" (
	"user_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pool_hidden_user_id_track_id_pk" PRIMARY KEY("user_id","track_id")
);
--> statement-breakpoint
ALTER TABLE "pool_entry" ADD COLUMN "gone_went_on" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD COLUMN "went_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pool_hidden" ADD CONSTRAINT "pool_hidden_user_id_listener_profile_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_hidden" ADD CONSTRAINT "pool_hidden_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_hidden" ADD CONSTRAINT "pool_hidden_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pool_hidden_track_id_idx" ON "pool_hidden" USING btree ("track_id");