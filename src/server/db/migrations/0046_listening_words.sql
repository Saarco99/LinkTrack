DROP TABLE "listening_extras" CASCADE;--> statement-breakpoint
DROP TABLE "feedback_answer" CASCADE;--> statement-breakpoint
DROP TYPE "public"."question_kind";--> statement-breakpoint
CREATE TABLE "listening_words" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"words" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listening_words_words_check" CHECK (jsonb_typeof("listening_words"."words") = 'object')
);
--> statement-breakpoint
ALTER TABLE "listening_words" ADD CONSTRAINT "listening_words_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;