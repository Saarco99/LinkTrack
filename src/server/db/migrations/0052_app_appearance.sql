ALTER TABLE "user" ADD COLUMN "app_theme" text DEFAULT 'studio' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "app_accent" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "pixel_font" boolean DEFAULT true NOT NULL;