CREATE TYPE "public"."listener_role" AS ENUM('dj', 'producer', 'label', 'press', 'music_lover');--> statement-breakpoint
CREATE TABLE "listener_profile" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"public_name" text NOT NULL,
	"role" "listener_role" NOT NULL,
	"genres" text[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "listener_profile" ADD CONSTRAINT "listener_profile_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;