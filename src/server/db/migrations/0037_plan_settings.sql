ALTER TYPE "public"."admin_audit_action" ADD VALUE 'plan_settings_changed' BEFORE 'billing_cancel_failed';--> statement-breakpoint
CREATE TABLE "plan_catalog" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"currency" text NOT NULL,
	"show_prices" boolean DEFAULT false NOT NULL,
	"version" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_catalog_one_row_check" CHECK ("plan_catalog"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "plan_setting" (
	"plan" "plan_id" PRIMARY KEY NOT NULL,
	"catalog_id" integer DEFAULT 1 NOT NULL,
	"name" text,
	"description" text,
	"storage_mb" integer NOT NULL,
	"monthly_price_minor" integer,
	"yearly_price_minor" integer,
	CONSTRAINT "plan_setting_storage_check" CHECK ("plan_setting"."storage_mb" > 0),
	CONSTRAINT "plan_setting_price_check" CHECK ("plan_setting"."monthly_price_minor" > 0 and "plan_setting"."yearly_price_minor" > 0),
	CONSTRAINT "plan_setting_basic_free_check" CHECK ("plan_setting"."plan" <> 'basic' or ("plan_setting"."monthly_price_minor" is null and "plan_setting"."yearly_price_minor" is null))
);
--> statement-breakpoint
ALTER TABLE "plan_catalog" ADD CONSTRAINT "plan_catalog_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_setting" ADD CONSTRAINT "plan_setting_catalog_id_plan_catalog_id_fk" FOREIGN KEY ("catalog_id") REFERENCES "public"."plan_catalog"("id") ON DELETE cascade ON UPDATE no action;