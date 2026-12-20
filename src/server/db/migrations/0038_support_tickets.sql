CREATE TYPE "public"."ticket_status" AS ENUM('open', 'answered', 'closed');--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'ticket_answered';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'ticket_status_changed';--> statement-breakpoint
CREATE TABLE "support_ticket" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"message" text NOT NULL,
	"page_path" text,
	"app_version" text,
	"status" "ticket_status" DEFAULT 'open' NOT NULL,
	"reply" text,
	"replied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_ticket_message_length_check" CHECK (char_length("support_ticket"."message") between 1 and 4000),
	CONSTRAINT "support_ticket_reply_length_check" CHECK (char_length("support_ticket"."reply") <= 4000),
	CONSTRAINT "support_ticket_page_path_length_check" CHECK (char_length("support_ticket"."page_path") <= 200)
);
--> statement-breakpoint
ALTER TABLE "support_ticket" ADD CONSTRAINT "support_ticket_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_ticket" ADD CONSTRAINT "support_ticket_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_ticket_workspace_id_user_id_created_at_idx" ON "support_ticket" USING btree ("workspace_id","user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "support_ticket_user_id_created_at_idx" ON "support_ticket" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "support_ticket_status_created_at_idx" ON "support_ticket" USING btree ("status","created_at" DESC NULLS LAST);