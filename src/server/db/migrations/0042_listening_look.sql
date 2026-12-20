CREATE TYPE "public"."logo_tone" AS ENUM('any', 'light', 'dark');--> statement-breakpoint
CREATE TYPE "public"."look_background" AS ENUM('black', 'night', 'plum', 'white', 'cream', 'mist');--> statement-breakpoint
CREATE TABLE "listening_look" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"accent" text NOT NULL,
	"background" "look_background" NOT NULL,
	"logo_public_id" text,
	"logo_storage_key" text,
	"logo_content_type" text,
	"logo_size_bytes" integer,
	"logo_width" integer,
	"logo_height" integer,
	"logo_tone" "logo_tone",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listening_look_logo_public_id_key" UNIQUE("logo_public_id"),
	CONSTRAINT "listening_look_logo_storage_key_key" UNIQUE("logo_storage_key"),
	CONSTRAINT "listening_look_accent_check" CHECK ("listening_look"."accent" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "listening_look_logo_complete_check" CHECK (num_nonnulls("listening_look"."logo_public_id", "listening_look"."logo_storage_key", "listening_look"."logo_content_type", "listening_look"."logo_size_bytes", "listening_look"."logo_width", "listening_look"."logo_height", "listening_look"."logo_tone") in (0, 7)),
	CONSTRAINT "listening_look_logo_content_type_check" CHECK ("listening_look"."logo_content_type" in ('image/webp', 'image/png')),
	CONSTRAINT "listening_look_logo_size_check" CHECK ("listening_look"."logo_size_bytes" > 0 and "listening_look"."logo_width" > 0 and "listening_look"."logo_height" > 0)
);
--> statement-breakpoint
ALTER TABLE "listening_look" ADD CONSTRAINT "listening_look_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;