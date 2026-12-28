CREATE TYPE "public"."question_kind" AS ENUM('yes_maybe_no', 'choose_one', 'short_text');--> statement-breakpoint
CREATE TABLE "feedback_answer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"feedback_id" uuid NOT NULL,
	"kind" "question_kind" NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_answer_question_key" UNIQUE("feedback_id","kind","question"),
	CONSTRAINT "feedback_answer_question_check" CHECK (char_length("feedback_answer"."question") between 1 and 80),
	CONSTRAINT "feedback_answer_answer_check" CHECK (char_length("feedback_answer"."answer") between 1 and 300),
	CONSTRAINT "feedback_answer_yes_maybe_no_check" CHECK ("feedback_answer"."kind" <> 'yes_maybe_no' or "feedback_answer"."answer" in ('yes', 'maybe', 'no'))
);
--> statement-breakpoint
ALTER TABLE "page_version" ADD COLUMN "asks_will_play" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "page_version" ADD COLUMN "questions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback_answer" ADD CONSTRAINT "feedback_answer_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_answer" ADD CONSTRAINT "feedback_answer_feedback_fk" FOREIGN KEY ("workspace_id","feedback_id") REFERENCES "public"."feedback"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_workspace_id_id_key" UNIQUE("workspace_id","id");--> statement-breakpoint
ALTER TABLE "page_version" ADD CONSTRAINT "page_version_questions_check" CHECK (jsonb_typeof("page_version"."questions") = 'array');