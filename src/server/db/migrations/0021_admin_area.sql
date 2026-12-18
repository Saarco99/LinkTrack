CREATE TYPE "public"."admin_audit_action" AS ENUM('admin_granted', 'admin_revoked', 'admin_signed_in', 'user_suspended', 'user_unsuspended', 'user_signed_out', 'plan_granted', 'plan_grant_revoked', 'legal_page_published', 'billing_cancel_failed');--> statement-breakpoint
CREATE TABLE "admin_audit_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid,
	"action" "admin_audit_action" NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text,
	"note" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "platform_role" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "suspend_reason" text;--> statement-breakpoint
ALTER TABLE "admin_audit_event" ADD CONSTRAINT "admin_audit_event_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_audit_event_created_at_idx" ON "admin_audit_event" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "admin_audit_event_target_idx" ON "admin_audit_event" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE FUNCTION "admin_audit_event_append_only"() RETURNS trigger AS $$
BEGIN
  -- The one allowed change: the actor's account was deleted (ON DELETE SET
  -- NULL), so the event stays and only loses who did it.
  IF TG_OP = 'UPDATE' AND NEW.actor_user_id IS NULL
    AND (to_jsonb(NEW) - 'actor_user_id') = (to_jsonb(OLD) - 'actor_user_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'admin_audit_event is append-only';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "admin_audit_event_append_only"
  BEFORE UPDATE OR DELETE ON "admin_audit_event"
  FOR EACH ROW EXECUTE FUNCTION "admin_audit_event_append_only"();
