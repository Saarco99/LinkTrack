CREATE TABLE "page_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"roles" "contact_role"[] DEFAULT '{}'::contact_role[] NOT NULL,
	"words" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_version_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "page_version_name_check" CHECK (char_length("page_version"."name") between 1 and 40),
	CONSTRAINT "page_version_words_check" CHECK (jsonb_typeof("page_version"."words") = 'object')
);
--> statement-breakpoint
ALTER TABLE "page_version" ADD CONSTRAINT "page_version_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;