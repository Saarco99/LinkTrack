CREATE TABLE "pool_chart" (
	"entry_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"points" integer NOT NULL,
	"worked_out_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pool_chart" ADD CONSTRAINT "pool_chart_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pool_chart" ADD CONSTRAINT "pool_chart_entry_fk" FOREIGN KEY ("workspace_id","entry_id") REFERENCES "public"."pool_entry"("workspace_id","id") ON DELETE cascade ON UPDATE no action;