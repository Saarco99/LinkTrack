CREATE TABLE "artist_picture" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"public_id" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artist_picture_public_id_key" UNIQUE("public_id"),
	CONSTRAINT "artist_picture_storage_key_key" UNIQUE("storage_key"),
	CONSTRAINT "artist_picture_content_type_check" CHECK ("artist_picture"."content_type" in ('image/webp', 'image/jpeg')),
	CONSTRAINT "artist_picture_size_check" CHECK ("artist_picture"."size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "artist_picture" ADD CONSTRAINT "artist_picture_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;