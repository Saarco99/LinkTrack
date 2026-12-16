CREATE TABLE "contact_duplicate_dismissal" (
	"workspace_id" uuid NOT NULL,
	"contact_a_id" uuid NOT NULL,
	"contact_b_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_duplicate_dismissal_pkey" PRIMARY KEY("workspace_id","contact_a_id","contact_b_id"),
	CONSTRAINT "contact_duplicate_dismissal_order_check" CHECK ("contact_duplicate_dismissal"."contact_a_id" < "contact_duplicate_dismissal"."contact_b_id")
);
--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "soundcloud_avatar_url" text;--> statement-breakpoint
ALTER TABLE "contact_duplicate_dismissal" ADD CONSTRAINT "contact_duplicate_dismissal_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_duplicate_dismissal" ADD CONSTRAINT "contact_duplicate_dismissal_contact_a_fk" FOREIGN KEY ("workspace_id","contact_a_id") REFERENCES "public"."contact"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_duplicate_dismissal" ADD CONSTRAINT "contact_duplicate_dismissal_contact_b_fk" FOREIGN KEY ("workspace_id","contact_b_id") REFERENCES "public"."contact"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contact_duplicate_dismissal_contact_b_id_idx" ON "contact_duplicate_dismissal" USING btree ("contact_b_id");--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_soundcloud_avatar_url_check" CHECK ("contact"."soundcloud_avatar_url" is null or ("contact"."soundcloud_url" is not null and "contact"."soundcloud_avatar_url" ~ '^https://([a-z0-9-]+\.)*sndcdn\.com/avatars-' and char_length("contact"."soundcloud_avatar_url") <= 300));