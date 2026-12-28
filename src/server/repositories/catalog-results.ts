import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  catalogEvent,
  catalogLink,
  catalogLinkTrack,
  catalogSession,
  catalogTrack,
  contact,
  track,
} from "@/server/db/schema";
import type { CatalogPersonTrack } from "@/server/domain/catalog-results";
import type { WillPlay } from "@/server/domain/listening/feedback";

const trackName = sql<string>`case when ${track.version} is null then ${track.title}
  else ${track.title} || ' (' || ${track.version} || ')' end`;

/**
 * What each person did with each track, tracks in the catalog's order (tracks
 * taken out since come last), people by name.
 */
export async function listCatalogPersonTracks(workspaceId: string): Promise<CatalogPersonTrack[]> {
  return db()
    .select({
      contactId: contact.id,
      name: contact.name,
      trackId: track.id,
      trackName,
      plays: catalogLinkTrack.plays,
      maxDepthPercent: catalogLinkTrack.maxDepthPercent,
      downloads: catalogLinkTrack.downloads,
      willPlay: catalogLinkTrack.willPlay,
    })
    .from(catalogLinkTrack)
    .innerJoin(
      catalogLink,
      and(
        eq(catalogLink.workspaceId, catalogLinkTrack.workspaceId),
        eq(catalogLink.id, catalogLinkTrack.catalogLinkId),
      ),
    )
    .innerJoin(
      contact,
      and(eq(contact.workspaceId, catalogLink.workspaceId), eq(contact.id, catalogLink.contactId)),
    )
    .innerJoin(
      track,
      and(
        eq(track.workspaceId, catalogLinkTrack.workspaceId),
        eq(track.id, catalogLinkTrack.trackId),
      ),
    )
    .leftJoin(
      catalogTrack,
      and(
        eq(catalogTrack.workspaceId, catalogLinkTrack.workspaceId),
        eq(catalogTrack.trackId, catalogLinkTrack.trackId),
      ),
    )
    .where(eq(catalogLinkTrack.workspaceId, workspaceId))
    .orderBy(
      sql`${catalogTrack.position} asc nulls last`,
      asc(track.title),
      asc(sql`lower(${contact.name})`),
      asc(contact.id),
    );
}

export interface CatalogSummary {
  /** People, each counted once. */
  opened: number;
  listened: number;
  downloads: number;
}

/** The catalog's numbers in one line, over everybody who has a page. */
export async function getCatalogSummary(workspaceId: string): Promise<CatalogSummary> {
  const [row] = await db()
    .select({
      opened: sql<number>`count(${catalogLink.firstViewedAt})::int`,
      listened: sql<number>`(count(*) filter (where ${catalogLink.plays} > 0))::int`,
      downloads: sql<number>`coalesce(sum(${catalogLink.downloads}), 0)::int`,
    })
    .from(catalogLink)
    .where(eq(catalogLink.workspaceId, workspaceId));
  return row ?? { opened: 0, listened: 0, downloads: 0 };
}

export type CatalogTimelineEntry = {
  id: string;
  happenedAt: Date;
  trackName: string | null;
} & (
  | { kind: "opened" | "played" | "downloaded" }
  | { kind: "listen_depth"; depthPercent: number }
  | { kind: "answered"; willPlay: WillPlay }
);

const DEPTHS = { progress_25: 25, progress_50: 50, progress_75: 75, complete: 100 } as const;
const TIMELINE_EVENTS = [
  "page_view",
  "play_start",
  "progress_25",
  "progress_50",
  "progress_75",
  "complete",
  "download",
] as const;

/** The person's catalog visits, plays, depth, downloads and answers, newest first. */
export async function getCatalogTimeline(
  workspaceId: string,
  contactId: string,
): Promise<CatalogTimelineEntry[]> {
  const database = db();
  const linkOfContact = and(
    eq(catalogLink.workspaceId, workspaceId),
    eq(catalogLink.contactId, contactId),
  );
  const [events, answers] = await Promise.all([
    database
      .select({
        id: catalogEvent.id,
        happenedAt: catalogEvent.createdAt,
        type: catalogEvent.type,
        trackName,
      })
      .from(catalogEvent)
      .innerJoin(
        catalogSession,
        and(
          eq(catalogSession.workspaceId, catalogEvent.workspaceId),
          eq(catalogSession.id, catalogEvent.catalogSessionId),
        ),
      )
      .innerJoin(catalogLink, eq(catalogLink.id, catalogSession.catalogLinkId))
      .leftJoin(
        track,
        and(eq(track.workspaceId, catalogEvent.workspaceId), eq(track.id, catalogEvent.trackId)),
      )
      .where(and(linkOfContact, inArray(catalogEvent.type, [...TIMELINE_EVENTS])))
      .orderBy(desc(catalogEvent.createdAt)),
    database
      .select({
        trackId: catalogLinkTrack.trackId,
        happenedAt: catalogLinkTrack.answeredAt,
        willPlay: catalogLinkTrack.willPlay,
        trackName,
      })
      .from(catalogLinkTrack)
      .innerJoin(catalogLink, eq(catalogLink.id, catalogLinkTrack.catalogLinkId))
      .innerJoin(
        track,
        and(
          eq(track.workspaceId, catalogLinkTrack.workspaceId),
          eq(track.id, catalogLinkTrack.trackId),
        ),
      )
      .where(and(linkOfContact, isNotNull(catalogLinkTrack.answeredAt))),
  ]);
  const entries: CatalogTimelineEntry[] = [];
  for (const event of events) {
    const base = { id: `catalog-event-${event.id}`, happenedAt: event.happenedAt };
    switch (event.type) {
      case "page_view":
        entries.push({ ...base, kind: "opened", trackName: null });
        break;
      case "play_start":
        entries.push({ ...base, kind: "played", trackName: event.trackName });
        break;
      case "download":
        entries.push({ ...base, kind: "downloaded", trackName: event.trackName });
        break;
      case "progress_25":
      case "progress_50":
      case "progress_75":
      case "complete":
        entries.push({
          ...base,
          kind: "listen_depth",
          depthPercent: DEPTHS[event.type],
          trackName: event.trackName,
        });
        break;
    }
  }
  for (const answer of answers) {
    if (answer.happenedAt === null || answer.willPlay === null) continue;
    entries.push({
      id: `catalog-answer-${answer.trackId}`,
      happenedAt: answer.happenedAt,
      kind: "answered",
      willPlay: answer.willPlay,
      trackName: answer.trackName,
    });
  }
  return entries.sort((a, b) => b.happenedAt.getTime() - a.happenedAt.getTime());
}
