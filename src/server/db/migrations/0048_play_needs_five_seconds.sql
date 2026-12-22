-- A play now needs more than 5 seconds of real listening (maintainer decision,
-- 2026-12-22; src/server/domain/listening/play.ts). Plays recorded before
-- then counted a press on play. This removes those that do not meet the new
-- rule and lowers the stored totals to match, so every screen agrees.
--
-- The totals survive event retention, so they are lowered by what is
-- removed, never recounted from the events that are left. A visit keeps its
-- play when it reached a listen-depth milestone on that track: depth implies
-- a play, and with 5 seconds or less heard that is only possible on a track
-- of 20 seconds or less. Listened time stays as it is: it was really heard.
CREATE TEMPORARY TABLE "short_play" AS
SELECT "e"."id", "e"."listen_session_id", "e"."track_id", "s"."listen_link_id"
FROM "listen_event" "e"
JOIN "listen_session" "s"
  ON "s"."workspace_id" = "e"."workspace_id" AND "s"."id" = "e"."listen_session_id"
LEFT JOIN "listen_session_track" "st"
  ON "st"."workspace_id" = "e"."workspace_id"
  AND "st"."listen_session_id" = "e"."listen_session_id"
  AND "st"."track_id" = "e"."track_id"
WHERE "e"."type" = 'play_start'
  AND CASE
    WHEN "e"."track_id" IS NULL THEN "s"."listened_ms"
    ELSE coalesce("st"."listened_ms", 0)
  END <= 5000
  AND NOT EXISTS (
    SELECT 1 FROM "listen_event" "d"
    WHERE "d"."listen_session_id" = "e"."listen_session_id"
      AND "d"."track_id" IS NOT DISTINCT FROM "e"."track_id"
      AND "d"."type" IN ('progress_25', 'progress_50', 'progress_75', 'complete')
  );--> statement-breakpoint
-- A release's track: one play less per visit removed.
UPDATE "listen_link_track" "lt"
SET "plays" = greatest("lt"."plays" - "c"."n", 0)
FROM (
  SELECT "listen_link_id", "track_id", count(*) AS "n"
  FROM "short_play"
  WHERE "track_id" IS NOT NULL
  GROUP BY "listen_link_id", "track_id"
) "c"
WHERE "lt"."listen_link_id" = "c"."listen_link_id" AND "lt"."track_id" = "c"."track_id";--> statement-breakpoint
-- The link counts visits: one less per visit left with no play on any track.
UPDATE "listen_link" "l"
SET "plays" = greatest("l"."plays" - "c"."n", 0)
FROM (
  SELECT "sp"."listen_link_id", count(DISTINCT "sp"."listen_session_id") AS "n"
  FROM "short_play" "sp"
  WHERE NOT EXISTS (
    SELECT 1 FROM "listen_event" "e"
    WHERE "e"."listen_session_id" = "sp"."listen_session_id"
      AND "e"."type" = 'play_start'
      AND "e"."id" NOT IN (SELECT "id" FROM "short_play")
  )
  GROUP BY "sp"."listen_link_id"
) "c"
WHERE "l"."id" = "c"."listen_link_id";--> statement-breakpoint
-- The heat map keeps only visits that played, as planHeard does.
UPDATE "listen_session" "s"
SET "heard" = NULL
FROM "short_play" "sp"
WHERE "sp"."track_id" IS NULL AND "s"."id" = "sp"."listen_session_id";--> statement-breakpoint
UPDATE "listen_session_track" "st"
SET "heard" = NULL
FROM "short_play" "sp"
WHERE "st"."listen_session_id" = "sp"."listen_session_id" AND "st"."track_id" = "sp"."track_id";--> statement-breakpoint
DELETE FROM "listen_event" WHERE "id" IN (SELECT "id" FROM "short_play");--> statement-breakpoint
DROP TABLE "short_play";
