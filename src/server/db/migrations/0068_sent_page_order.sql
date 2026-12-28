DROP INDEX "listen_session_workspace_id_started_at_idx";--> statement-breakpoint
CREATE INDEX "message_workspace_id_latest_idx" ON "message" USING btree ("workspace_id",coalesce("sent_at", "updated_at", "created_at") desc,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "listen_link_token_message_id_idx" ON "listen_link_token" USING btree ("message_id");