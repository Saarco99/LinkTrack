CREATE TABLE "artist_page_day" (
	"workspace_id" uuid NOT NULL,
	"day" date NOT NULL,
	"visitors" integer NOT NULL,
	CONSTRAINT "artist_page_day_workspace_id_day_pk" PRIMARY KEY("workspace_id","day"),
	CONSTRAINT "artist_page_day_visitors_check" CHECK ("artist_page_day"."visitors" > 0)
);
--> statement-breakpoint
ALTER TABLE "artist_page_day" ADD CONSTRAINT "artist_page_day_workspace_id_artist_page_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."artist_page"("workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artist_page_day_day_idx" ON "artist_page_day" USING btree ("day");