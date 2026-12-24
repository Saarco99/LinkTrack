-- Merges from before 0055 left the second entry of a person who was in one
-- campaign twice without saying whose it is. The merge's audit entry tells: the
-- entry was let go in the same transaction, moments after it began. An entry is
-- linked only when everything agrees: no later merge had begun, the merge left
-- exactly as many entries as are found for it, and the person it kept is in that
-- campaign. Merges can overlap, and an entry then counts for the later one. So
-- the count must be right for every merge in a row before it too, up to a pause
-- far longer than a merge takes: then none was counted for the wrong one. Later
-- merges of the person are followed. All others stay as they are.
WITH RECURSIVE "merge" AS (
	SELECT
		"id",
		"workspace_id",
		"entity_id" AS "kept",
		"meta"->>'mergedContactId' AS "gone",
		-- Text, so that no odd value can stop the update.
		"meta"->>'unlinkedRecipients' AS "left_behind",
		-- "updated_at" comes from the app, which counts in milliseconds.
		date_trunc('milliseconds', "created_at") AS "began"
	FROM "audit_log"
	WHERE "action" = 'contact.merged'
), "entry" AS (
	SELECT "campaign_recipient"."id", "latest"."merge_id"
	FROM "campaign_recipient"
	CROSS JOIN LATERAL (
		SELECT "merge"."id" AS "merge_id", "began"
		FROM "merge"
		WHERE "merge"."workspace_id" = "campaign_recipient"."workspace_id"
			AND "began" <= "campaign_recipient"."updated_at"
		ORDER BY "began" DESC
		LIMIT 1
	) AS "latest"
	WHERE "campaign_recipient"."contact_id" IS NULL
		AND "campaign_recipient"."merged_contact_id" IS NULL
		-- Empty once the person was erased.
		AND "campaign_recipient"."display_name_snapshot" IS NOT NULL
		AND "campaign_recipient"."updated_at" < "latest"."began" + interval '30 seconds'
), "counted" AS (
	SELECT
		"merge".*,
		"left_behind" IS DISTINCT FROM (
			SELECT count(*) FROM "entry" WHERE "entry"."merge_id" = "merge"."id"
		)::text AS "is_off",
		"began" - lag("began") OVER (PARTITION BY "workspace_id" ORDER BY "began")
			> interval '10 minutes' AS "after_pause"
	FROM "merge"
), "in_a_row" AS (
	SELECT *, count(*) FILTER (WHERE "after_pause")
		OVER (PARTITION BY "workspace_id" ORDER BY "began") AS "which_row"
	FROM "counted"
), "checked" AS (
	-- Merges that began at the same moment are checked together.
	SELECT *, count(*) FILTER (WHERE "is_off")
		OVER (PARTITION BY "workspace_id", "which_row" ORDER BY "began") AS "off_so_far"
	FROM "in_a_row"
), "person" AS (
	SELECT "entry"."id", "workspace_id", "kept", "began"
	FROM "entry"
	JOIN "checked" ON "checked"."id" = "entry"."merge_id"
	WHERE "off_so_far" = 0
	-- Not UNION ALL, which would follow a merge into oneself for ever.
	UNION
	SELECT "person"."id", "person"."workspace_id", "merge"."kept", "merge"."began"
	FROM "person"
	JOIN "merge" ON "merge"."workspace_id" = "person"."workspace_id"
		AND "merge"."gone" = "person"."kept"
		AND "merge"."began" >= "person"."began"
)
UPDATE "campaign_recipient" SET "merged_contact_id" = "contact"."id"
FROM "person"
JOIN "contact" ON "contact"."workspace_id" = "person"."workspace_id" AND "contact"."id"::text = "person"."kept"
WHERE "campaign_recipient"."id" = "person"."id"
	AND EXISTS (
		SELECT 1 FROM "campaign_recipient" AS "own"
		WHERE "own"."workspace_id" = "campaign_recipient"."workspace_id"
			AND "own"."campaign_id" = "campaign_recipient"."campaign_id"
			AND "own"."contact_id" = "contact"."id"
	);
