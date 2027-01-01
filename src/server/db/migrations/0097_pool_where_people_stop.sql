CREATE TYPE "public"."pool_curve_kind" AS ENUM('short', 'full');--> statement-breakpoint
CREATE TABLE "pool_curve" (
	"entry_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "pool_curve_kind" NOT NULL,
	"version" uuid DEFAULT gen_random_uuid() NOT NULL,
	"audio_id" uuid NOT NULL,
	"start_ms" integer NOT NULL,
	"listeners" integer DEFAULT 0 NOT NULL,
	"heard" integer[] NOT NULL,
	CONSTRAINT "pool_curve_entry_id_kind_pk" PRIMARY KEY("entry_id","kind")
);
--> statement-breakpoint
ALTER TABLE "pool_listen" ADD COLUMN "short_curve" uuid;--> statement-breakpoint
ALTER TABLE "pool_listen" ADD COLUMN "full_curve" uuid;--> statement-breakpoint
ALTER TABLE "pool_curve" ADD CONSTRAINT "pool_curve_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_curve" ADD CONSTRAINT "pool_curve_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;