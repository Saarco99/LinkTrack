ALTER TABLE "page_version" ADD COLUMN "hides" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD COLUMN "page_version_id" uuid;--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD COLUMN "normal_page" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD CONSTRAINT "campaign_recipient_page_version_fk" FOREIGN KEY ("workspace_id","page_version_id") REFERENCES "public"."page_version"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaign_recipient_page_version_idx" ON "campaign_recipient" USING btree ("workspace_id","page_version_id") WHERE "campaign_recipient"."page_version_id" is not null;--> statement-breakpoint
ALTER TABLE "page_version" ADD CONSTRAINT "page_version_hides_check" CHECK ("page_version"."hides" <@ array['highlight', 'about', 'links']);--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD CONSTRAINT "campaign_recipient_page_check" CHECK (not ("campaign_recipient"."normal_page" and "campaign_recipient"."page_version_id" is not null));