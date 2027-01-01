import "server-only";
import { and, eq, isNotNull, min, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  catalogEvent,
  catalogLink,
  catalogSession,
  contact,
  listenEvent,
  listenLink,
  listenSession,
  message,
  release,
  track,
} from "@/server/db/schema";
import type { BellRow } from "@/server/domain/contact-bell";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";

/** "Tell me when they listen". Pressed again, it counts from then on. */
export async function setContactBell(
  workspaceId: string,
  contactId: string,
  on: boolean,
): Promise<boolean> {
  const rows = await db()
    .update(contact)
    .set({ bellSince: on ? sql`coalesce(${contact.bellSince}, now())` : null })
    .where(
      and(
        eq(contact.workspaceId, workspaceId),
        eq(contact.id, contactId),
        eq(contact.isSample, false),
      ),
    )
    .returning({ id: contact.id });
  return rows.length > 0;
}

const firstPlay = (event: typeof listenEvent | typeof catalogEvent) =>
  min(event.createdAt).mapWith(event.createdAt);

/**
 * What everybody with a bell did, on each of their links and in the catalog:
 * the first time of each, whenever it was. The rules are those of every other
 * number (repositories/phone-news.ts): robots and the artist's own visits never
 * get this far, and a play is more than 5 seconds. Opening the catalog's page is
 * left out, because it is about no track.
 */
export async function bellRows(workspaceId: string): Promise<BellRow[]> {
  const hasBell = and(
    eq(contact.workspaceId, workspaceId),
    isNotNull(contact.bellSince),
    eq(contact.isSample, false),
  );
  const played = db()
    .select({ linkId: listenSession.listenLinkId, at: firstPlay(listenEvent).as("first_play") })
    .from(listenEvent)
    .innerJoin(
      listenSession,
      and(
        eq(listenSession.workspaceId, listenEvent.workspaceId),
        eq(listenSession.id, listenEvent.listenSessionId),
      ),
    )
    .where(
      and(
        eq(listenEvent.workspaceId, workspaceId),
        eq(listenEvent.type, "play_start"),
        eq(listenSession.listenLinkId, listenLink.id),
      ),
    )
    .groupBy(listenSession.listenLinkId)
    .as("played");

  const [onLinks, inCatalog] = await Promise.all([
    db()
      .select({
        person: contact.id,
        name: contact.name,
        since: contact.bellSince,
        trackId: campaign.trackId,
        releaseId: campaign.releaseId,
        title: subjectTitle,
        messageId: message.id,
        openedAt: listenLink.firstViewedAt,
        playedAt: played.at,
      })
      .from(contact)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, contact.workspaceId),
          eq(campaignRecipient.contactId, contact.id),
        ),
      )
      .innerJoin(
        campaign,
        and(
          eq(campaign.workspaceId, campaignRecipient.workspaceId),
          eq(campaign.id, campaignRecipient.campaignId),
        ),
      )
      .innerJoin(
        listenLink,
        and(
          eq(listenLink.workspaceId, campaignRecipient.workspaceId),
          eq(listenLink.campaignRecipientId, campaignRecipient.id),
        ),
      )
      .leftJoin(track, trackOfCampaign)
      .leftJoin(release, releaseOfCampaign)
      .leftJoin(
        message,
        and(
          eq(message.workspaceId, campaignRecipient.workspaceId),
          eq(message.campaignRecipientId, campaignRecipient.id),
          eq(message.kind, "initial"),
        ),
      )
      .leftJoinLateral(played, sql`true`)
      .where(and(hasBell, isNotNull(listenLink.firstViewedAt))),
    db()
      .select({
        person: contact.id,
        name: contact.name,
        since: contact.bellSince,
        trackId: track.id,
        title: track.title,
        playedAt: firstPlay(catalogEvent),
      })
      .from(contact)
      .innerJoin(
        catalogLink,
        and(
          eq(catalogLink.workspaceId, contact.workspaceId),
          eq(catalogLink.contactId, contact.id),
        ),
      )
      .innerJoin(
        catalogSession,
        and(
          eq(catalogSession.workspaceId, catalogLink.workspaceId),
          eq(catalogSession.catalogLinkId, catalogLink.id),
        ),
      )
      .innerJoin(
        catalogEvent,
        and(
          eq(catalogEvent.workspaceId, catalogSession.workspaceId),
          eq(catalogEvent.catalogSessionId, catalogSession.id),
          eq(catalogEvent.type, "play_start"),
        ),
      )
      .innerJoin(track, eq(track.id, catalogEvent.trackId))
      .where(hasBell)
      .groupBy(contact.id, track.id),
  ]);

  return [
    ...onLinks.flatMap(({ since, trackId, releaseId, messageId, ...row }): BellRow[] => {
      const subject = releaseId ?? trackId;
      if (since === null || subject === null) return [];
      const path = messageId === null ? "/sent" : (`/sent?message=${messageId}` as const);
      return [{ ...row, since, subject, of: releaseId === null ? "track" : "release", path }];
    }),
    ...inCatalog.flatMap(({ since, trackId, ...row }): BellRow[] =>
      since === null
        ? []
        : [
            {
              ...row,
              since,
              subject: trackId,
              of: "track",
              openedAt: null,
              path: "/tracks/catalog/results",
            },
          ],
    ),
  ];
}
