CREATE TABLE "campaign_preset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"list_name" text,
	"channel_account_id" uuid,
	"subject_template" text NOT NULL,
	"body_template" text NOT NULL,
	"link_expiry_days" integer DEFAULT 30 NOT NULL,
	"allow_download" boolean DEFAULT false NOT NULL,
	"auto_draft_on_new_track" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_preset_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "campaign_preset_link_expiry_days_check" CHECK ("campaign_preset"."link_expiry_days" between 1 and 365)
);
--> statement-breakpoint
ALTER TABLE "campaign_preset" ADD CONSTRAINT "campaign_preset_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_preset" ADD CONSTRAINT "campaign_preset_channel_account_fk" FOREIGN KEY ("workspace_id","channel_account_id") REFERENCES "public"."channel_account"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaign_preset_workspace_id_idx" ON "campaign_preset" USING btree ("workspace_id");