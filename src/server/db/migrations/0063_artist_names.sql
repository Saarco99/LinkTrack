-- Artists who signed up without ever saving their profile sent pages without
-- a name. New accounts store it at sign-up; this gives it to the earlier ones.
INSERT INTO "artist_profile" ("workspace_id", "display_name")
SELECT DISTINCT ON ("workspace_member"."workspace_id")
  "workspace_member"."workspace_id",
  left(btrim("user"."name"), 100)
FROM "workspace_member"
INNER JOIN "user" ON "user"."id" = "workspace_member"."user_id"
WHERE "workspace_member"."role" = 'owner' AND btrim("user"."name") <> ''
ORDER BY "workspace_member"."workspace_id", "workspace_member"."created_at"
ON CONFLICT ("workspace_id") DO NOTHING;
