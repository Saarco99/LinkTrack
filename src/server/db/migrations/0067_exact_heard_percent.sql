-- How much someone heard now shows the real share of the track, also below a
-- quarter (src/server/domain/listening/heard.ts, heardPercent). Until now only
-- the milestones at 25, 50 and 75 % and the end were stored. This raises the
-- totals of earlier visits from the parts of the track they recorded. It never
-- lowers one: a total can come from a visit that retention already removed.
--
-- The share is of the sound that visit heard, or of the track where that
-- length was not kept yet, and at least up to the last part heard. 100 stays
-- for "to the end", which is a milestone.
CREATE TEMPORARY TABLE "heard_share" AS
SELECT "v"."listen_link_id", "v"."track_id",
  max(least(99, greatest(1, floor(100 * "h"."ms" / greatest("v"."length_ms", "h"."last_ms")))))::smallint AS "percent"
FROM (
  SELECT "s"."listen_link_id", NULL::uuid AS "track_id", "s"."heard",
    coalesce(nullif("s"."heard_length_ms", 0), nullif("t"."duration_seconds", 0) * 1000) AS "length_ms"
  FROM "listen_session" "s"
  JOIN "listen_link" "l" ON "l"."workspace_id" = "s"."workspace_id" AND "l"."id" = "s"."listen_link_id"
  JOIN "campaign_recipient" "r"
    ON "r"."workspace_id" = "l"."workspace_id" AND "r"."id" = "l"."campaign_recipient_id"
  JOIN "campaign" "c" ON "c"."workspace_id" = "r"."workspace_id" AND "c"."id" = "r"."campaign_id"
  LEFT JOIN "track" "t" ON "t"."workspace_id" = "c"."workspace_id" AND "t"."id" = "c"."track_id"
  WHERE "c"."release_id" IS NULL AND jsonb_typeof("s"."heard") = 'array'
  UNION ALL
  SELECT "s"."listen_link_id", "st"."track_id", "st"."heard",
    coalesce(nullif("st"."heard_length_ms", 0), nullif("t"."duration_seconds", 0) * 1000)
  FROM "listen_session_track" "st"
  JOIN "listen_session" "s"
    ON "s"."workspace_id" = "st"."workspace_id" AND "s"."id" = "st"."listen_session_id"
  JOIN "track" "t" ON "t"."workspace_id" = "st"."workspace_id" AND "t"."id" = "st"."track_id"
  WHERE jsonb_typeof("st"."heard") = 'array'
) "v"
CROSS JOIN LATERAL (
  SELECT sum(("run"->>1)::numeric - ("run"->>0)::numeric) AS "ms",
    max(("run"->>1)::numeric) AS "last_ms"
  FROM jsonb_array_elements("v"."heard") "run"
) "h"
WHERE "h"."ms" > 0 AND "v"."length_ms" > 0
GROUP BY "v"."listen_link_id", "v"."track_id";--> statement-breakpoint
-- The app is running: a visit locks its link before the link's tracks
-- (listen-activity.ts, recordBeacon), so this does too.
SELECT 1 FROM "listen_link"
WHERE "id" IN (SELECT "listen_link_id" FROM "heard_share")
ORDER BY "id" FOR NO KEY UPDATE;--> statement-breakpoint
UPDATE "listen_link_track" "lt"
SET "max_depth_percent" = "h"."percent"
FROM "heard_share" "h"
WHERE "lt"."listen_link_id" = "h"."listen_link_id" AND "lt"."track_id" = "h"."track_id"
  AND "lt"."max_depth_percent" < "h"."percent";--> statement-breakpoint
UPDATE "listen_link" "l"
SET "max_depth_percent" = "h"."percent"
FROM "heard_share" "h"
WHERE "l"."id" = "h"."listen_link_id" AND "h"."track_id" IS NULL
  AND "l"."max_depth_percent" < "h"."percent";--> statement-breakpoint
-- A release: the average over the tracks it has now, as releaseDepthPercent.
UPDATE "listen_link" "l"
SET "max_depth_percent" = "a"."percent"
FROM (
  SELECT "l"."id",
    greatest(1, floor(avg(coalesce("lt"."max_depth_percent", 0))))::smallint AS "percent"
  FROM "listen_link" "l"
  JOIN "campaign_recipient" "r"
    ON "r"."workspace_id" = "l"."workspace_id" AND "r"."id" = "l"."campaign_recipient_id"
  JOIN "campaign" "c" ON "c"."workspace_id" = "r"."workspace_id" AND "c"."id" = "r"."campaign_id"
  JOIN "release_track" "rt"
    ON "rt"."workspace_id" = "c"."workspace_id" AND "rt"."release_id" = "c"."release_id"
  LEFT JOIN "listen_link_track" "lt"
    ON "lt"."listen_link_id" = "l"."id" AND "lt"."track_id" = "rt"."track_id"
  WHERE "l"."id" IN (SELECT "listen_link_id" FROM "heard_share" WHERE "track_id" IS NOT NULL)
  GROUP BY "l"."id"
  HAVING sum(coalesce("lt"."max_depth_percent", 0)) > 0
) "a"
WHERE "l"."id" = "a"."id" AND "l"."max_depth_percent" < "a"."percent";--> statement-breakpoint
DROP TABLE "heard_share";
