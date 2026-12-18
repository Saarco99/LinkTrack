CREATE TABLE "workspace_traffic_daily" (
	"workspace_id" uuid NOT NULL,
	"day" date NOT NULL,
	"bytes_served" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "workspace_traffic_daily_workspace_id_day_pk" PRIMARY KEY("workspace_id","day")
);
--> statement-breakpoint
ALTER TABLE "workspace_traffic_daily" ADD CONSTRAINT "workspace_traffic_daily_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;