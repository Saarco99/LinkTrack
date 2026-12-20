import "server-only";
import { and, eq, lt, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import { listenEvent } from "@/server/db/schema";

const earlierPlay = alias(listenEvent, "earlier_play");

/**
 * Of a `play_start` event: the visit had not played anything before. A visit
 * to a release starts one play per track, and counts as one play like any
 * other visit.
 */
export function isFirstPlayOfVisit() {
  return notExists(
    db()
      .select({ one: sql`1` })
      .from(earlierPlay)
      .where(
        and(
          eq(earlierPlay.workspaceId, listenEvent.workspaceId),
          eq(earlierPlay.listenSessionId, listenEvent.listenSessionId),
          eq(earlierPlay.type, "play_start"),
          lt(earlierPlay.id, listenEvent.id),
        ),
      ),
  );
}
