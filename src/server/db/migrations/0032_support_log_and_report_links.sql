CREATE TYPE "public"."support_kind" AS ENUM('radio', 'dj_set', 'chart', 'playlist', 'other');--> statement-breakpoint
CREATE TABLE "support_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"contact_id" uuid,
	"supporter_name" text,
	"kind" "support_kind" NOT NULL,
	"outlet" text,
	"played_on" date NOT NULL,
	"url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_entry_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "support_entry_who_check" CHECK ("support_entry"."contact_id" is not null or "support_entry"."supporter_name" is not null),
	CONSTRAINT "support_entry_length_check" CHECK (char_length("support_entry"."supporter_name") <= 200 and char_length("support_entry"."outlet") <= 200 and char_length("support_entry"."url") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "track_report_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"label" text,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_report_link_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "track_report_link_label_length_check" CHECK (char_length("track_report_link"."label") <= 100)
);
--> statement-breakpoint
ALTER TABLE "support_entry" ADD CONSTRAINT "support_entry_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_entry" ADD CONSTRAINT "support_entry_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_entry" ADD CONSTRAINT "support_entry_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contact"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_report_link" ADD CONSTRAINT "track_report_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_report_link" ADD CONSTRAINT "track_report_link_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_report_link" ADD CONSTRAINT "track_report_link_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_entry_workspace_id_track_id_idx" ON "support_entry" USING btree ("workspace_id","track_id");--> statement-breakpoint
CREATE INDEX "support_entry_contact_id_idx" ON "support_entry" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "track_report_link_workspace_id_track_id_idx" ON "track_report_link" USING btree ("workspace_id","track_id");