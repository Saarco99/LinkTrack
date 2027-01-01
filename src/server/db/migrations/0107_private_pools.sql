CREATE TYPE "public"."private_pool_adders" AS ENUM('everybody', 'managers');--> statement-breakpoint
CREATE TABLE "private_pool" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"maker_id" uuid NOT NULL,
	"name" text NOT NULL,
	"adders" "private_pool_adders" DEFAULT 'everybody' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "private_pool_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "private_pool_name_check" CHECK (char_length("private_pool"."name") between 1 and 40)
);
--> statement-breakpoint
CREATE TABLE "private_pool_invite" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pool_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"invited_by" uuid NOT NULL,
	"for_whom" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "private_pool_invite_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "private_pool_invite_for_whom_check" CHECK (char_length("private_pool_invite"."for_whom") between 1 and 40)
);
--> statement-breakpoint
CREATE TABLE "private_pool_member" (
	"pool_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"is_manager" boolean DEFAULT false NOT NULL,
	"invited_by" uuid,
	"invited_as" text,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "private_pool_member_pool_id_user_id_pk" PRIMARY KEY("pool_id","user_id"),
	CONSTRAINT "private_pool_member_workspace_id_pool_id_user_id_key" UNIQUE("workspace_id","pool_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "private_pool_taken_out" (
	"pool_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"taken_out_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "private_pool_taken_out_pool_id_user_id_pk" PRIMARY KEY("pool_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "private_pool_track" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"pool_id" uuid NOT NULL,
	"added_by" uuid NOT NULL,
	"statement_version" smallint NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "private_pool_track_workspace_id_id_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "private_pool_track_pool_id_track_id_key" UNIQUE("pool_id","track_id")
);
--> statement-breakpoint
ALTER TABLE "private_pool" ADD CONSTRAINT "private_pool_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool" ADD CONSTRAINT "private_pool_maker_id_listener_profile_user_id_fk" FOREIGN KEY ("maker_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_invite" ADD CONSTRAINT "private_pool_invite_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_invite" ADD CONSTRAINT "private_pool_invite_member_fk" FOREIGN KEY ("workspace_id","pool_id","invited_by") REFERENCES "public"."private_pool_member"("workspace_id","pool_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_member" ADD CONSTRAINT "private_pool_member_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_member" ADD CONSTRAINT "private_pool_member_user_id_listener_profile_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."listener_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_member" ADD CONSTRAINT "private_pool_member_invited_by_listener_profile_user_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."listener_profile"("user_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_member" ADD CONSTRAINT "private_pool_member_pool_fk" FOREIGN KEY ("workspace_id","pool_id") REFERENCES "public"."private_pool"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_taken_out" ADD CONSTRAINT "private_pool_taken_out_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_taken_out" ADD CONSTRAINT "private_pool_taken_out_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_taken_out" ADD CONSTRAINT "private_pool_taken_out_pool_fk" FOREIGN KEY ("workspace_id","pool_id") REFERENCES "public"."private_pool"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_track" ADD CONSTRAINT "private_pool_track_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_track" ADD CONSTRAINT "private_pool_track_track_fk" FOREIGN KEY ("workspace_id","track_id") REFERENCES "public"."track"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_pool_track" ADD CONSTRAINT "private_pool_track_member_fk" FOREIGN KEY ("pool_id","added_by") REFERENCES "public"."private_pool_member"("pool_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "private_pool_maker_id_idx" ON "private_pool" USING btree ("maker_id");--> statement-breakpoint
CREATE INDEX "private_pool_invite_pool_id_idx" ON "private_pool_invite" USING btree ("pool_id");--> statement-breakpoint
CREATE INDEX "private_pool_member_user_id_idx" ON "private_pool_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "private_pool_member_invited_by_idx" ON "private_pool_member" USING btree ("invited_by");--> statement-breakpoint
CREATE INDEX "private_pool_taken_out_user_id_idx" ON "private_pool_taken_out" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "private_pool_track_workspace_id_track_id_idx" ON "private_pool_track" USING btree ("workspace_id","track_id");--> statement-breakpoint
CREATE INDEX "private_pool_track_pool_id_added_by_idx" ON "private_pool_track" USING btree ("pool_id","added_by");