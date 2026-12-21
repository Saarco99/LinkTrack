CREATE TYPE "public"."heading_font" AS ENUM('pixel', 'clean', 'serif', 'mono', 'dots');--> statement-breakpoint
CREATE TYPE "public"."look_backdrop" AS ENUM('plain', 'artwork', 'picture');--> statement-breakpoint
CREATE TYPE "public"."question_kind" AS ENUM('text', 'choice');--> statement-breakpoint
CREATE TABLE "listening_extras" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"press_kit_url" text,
	"released_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listening_extras_questions_check" CHECK (jsonb_typeof("listening_extras"."questions") = 'array' and jsonb_array_length("listening_extras"."questions") <= 3),
	CONSTRAINT "listening_extras_released_links_check" CHECK (jsonb_typeof("listening_extras"."released_links") = 'array' and jsonb_array_length("listening_extras"."released_links") <= 3),
	CONSTRAINT "listening_extras_press_kit_url_check" CHECK ("listening_extras"."press_kit_url" ~ '^https://' and char_length("listening_extras"."press_kit_url") <= 500)
);
--> statement-breakpoint
CREATE TABLE "feedback_answer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"listen_link_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"question_text" text NOT NULL,
	"question_kind" "question_kind" NOT NULL,
	"position" smallint NOT NULL,
	"answer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_answer_link_question_key" UNIQUE("listen_link_id","question_id"),
	CONSTRAINT "feedback_answer_length_check" CHECK (char_length("feedback_answer"."answer") between 1 and 300 and char_length("feedback_answer"."question_text") between 1 and 200),
	CONSTRAINT "feedback_answer_position_check" CHECK ("feedback_answer"."position" between 0 and 2)
);
--> statement-breakpoint
ALTER TABLE "listening_look" ADD COLUMN "heading_font" "heading_font" DEFAULT 'pixel' NOT NULL;--> statement-breakpoint
ALTER TABLE "listening_look" ADD COLUMN "backdrop" "look_backdrop" DEFAULT 'plain' NOT NULL;--> statement-breakpoint
ALTER TABLE "listening_look" ADD COLUMN "backdrop_public_id" text;--> statement-breakpoint
ALTER TABLE "listening_look" ADD COLUMN "backdrop_storage_key" text;--> statement-breakpoint
ALTER TABLE "listening_look" ADD COLUMN "backdrop_content_type" text;--> statement-breakpoint
ALTER TABLE "listening_look" ADD COLUMN "backdrop_size_bytes" integer;--> statement-breakpoint
ALTER TABLE "listening_look" ADD COLUMN "backdrop_width" integer;--> statement-breakpoint
ALTER TABLE "listening_look" ADD COLUMN "backdrop_height" integer;--> statement-breakpoint
ALTER TABLE "listening_extras" ADD CONSTRAINT "listening_extras_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_answer" ADD CONSTRAINT "feedback_answer_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_answer" ADD CONSTRAINT "feedback_answer_listen_link_fk" FOREIGN KEY ("workspace_id","listen_link_id") REFERENCES "public"."listen_link"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listening_look" ADD CONSTRAINT "listening_look_backdrop_public_id_key" UNIQUE("backdrop_public_id");--> statement-breakpoint
ALTER TABLE "listening_look" ADD CONSTRAINT "listening_look_backdrop_storage_key_key" UNIQUE("backdrop_storage_key");--> statement-breakpoint
ALTER TABLE "listening_look" ADD CONSTRAINT "listening_look_backdrop_picture_check" CHECK (num_nonnulls("listening_look"."backdrop_public_id", "listening_look"."backdrop_storage_key", "listening_look"."backdrop_content_type", "listening_look"."backdrop_size_bytes", "listening_look"."backdrop_width", "listening_look"."backdrop_height") = case when "listening_look"."backdrop" = 'picture' then 6 else 0 end);--> statement-breakpoint
ALTER TABLE "listening_look" ADD CONSTRAINT "listening_look_backdrop_content_type_check" CHECK ("listening_look"."backdrop_content_type" in ('image/webp', 'image/jpeg'));--> statement-breakpoint
ALTER TABLE "listening_look" ADD CONSTRAINT "listening_look_backdrop_size_check" CHECK ("listening_look"."backdrop_size_bytes" > 0 and "listening_look"."backdrop_width" > 0 and "listening_look"."backdrop_height" > 0);