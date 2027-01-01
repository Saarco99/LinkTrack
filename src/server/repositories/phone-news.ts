import "server-only";
import { and, eq, gt, gte, isNotNull, lt, lte, max, notExists, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  catalogEvent,
  catalogLink,
  catalogLinkTrack,
  catalogSession,
  contact,
  feedback,
  listenEvent,
  listenLink,
  listenSession,
  message,
  release,
  reply,
  track,
} from "@/server/db/schema";
import { pairOf } from "@/server/domain/contact-bell";
import {
  countDeeds,
  type ARTIST_KINDS,
  type Deed,
  type PeopleCount,
} from "@/server/domain/phone-news";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";
import { isFirstPlayOfVisit } from "./first-play";
import { notSampleMessage } from "./sample-data";

/** After the first moment, up to and with the second one. */
export interface NewsWindow {
  after: Date;
  until: Date;
}

/** Of a catalog's `play_start`: the visit had not played anything before. */
function isFirstCatalogPlay(): SQL {
  const earlier = alias(catalogEvent, "earlier_catalog_play");
  return notExists(
    db()
      .select({ one: sql`1` })
      .from(earlier)
      .where(
        and(
          eq(earlier.workspaceId, catalogEvent.workspaceId),
          eq(earlier.catalogSessionId, catalogEvent.catalogSessionId),
          eq(earlier.type, "play_start"),
          lt(earlier.id, catalogEvent.id),
        ),
      ),
  );
}

/** A moment of a grouped row, which always has one. */
const newest = (moment: AnyPgColumn<{ data: Date }>) =>
  sql`${max(moment)}`.mapWith((value: string) => moment.mapFromDriverValue(value) as Date);

/**
 * How many people played, answered or downloaded something in private: by a
 * campaign's listening links and in the catalog. Counted by the rules of every
 * other number: a play is a visit's first `play_start`, which is there only
 * after more than 5 seconds of real sound, and sample data is not real. The
 * artist's own visits and robots never get this far (ADR-0002).
 *
 * `toldByBell` are the first plays of contacts with a bell (domain/contact-bell.ts).
 * They have a notification of their own, and nobody is counted twice.
 */
export async function peopleSince(
  workspaceId: string,
  { after, until }: NewsWindow,
  toldByBell: ReadonlySet<string> = new Set(),
): Promise<Record<(typeof ARTIST_KINDS)[number], PeopleCount>> {
  const within = (moment: AnyPgColumn) => and(gt(moment, after), lte(moment, until));
  // Somebody who was deleted from the contacts is still one person.
  const recipient = sql<string>`coalesce(${campaignRecipient.contactId}, ${campaignRecipient.id})`;
  const sent = sql<string>`coalesce(${campaign.releaseId}, ${campaign.trackId})`;
  const onLink = { person: recipient, name: contact.name, subject: sent, title: subjectTitle };
  const ofLink = [recipient, contact.name, sent, subjectTitle];
  const ofCatalog = [catalogLink.contactId, contact.name, track.id, track.title];
  const campaignOfRecipient = and(
    eq(campaign.workspaceId, campaignRecipient.workspaceId),
    eq(campaign.id, campaignRecipient.campaignId),
  );
  const contactOfRecipient = and(
    eq(contact.workspaceId, campaignRecipient.workspaceId),
    eq(contact.id, campaignRecipient.contactId),
  );
  const inCatalogOf = { person: catalogLink.contactId, name: contact.name, subject: track.id };

  const onLinks = (type: "play_start" | "download"): Promise<Deed[]> =>
    db()
      .select({ ...onLink, at: newest(listenEvent.createdAt) })
      .from(listenEvent)
      .innerJoin(
        listenSession,
        and(
          eq(listenSession.workspaceId, listenEvent.workspaceId),
          eq(listenSession.id, listenEvent.listenSessionId),
        ),
      )
      .innerJoin(
        listenLink,
        and(
          eq(listenLink.workspaceId, listenSession.workspaceId),
          eq(listenLink.id, listenSession.listenLinkId),
        ),
      )
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, listenLink.workspaceId),
          eq(campaignRecipient.id, listenLink.campaignRecipientId),
        ),
      )
      .innerJoin(campaign, campaignOfRecipient)
      .leftJoin(track, trackOfCampaign)
      .leftJoin(release, releaseOfCampaign)
      .leftJoin(contact, contactOfRecipient)
      .where(
        and(
          eq(listenEvent.workspaceId, workspaceId),
          eq(listenEvent.type, type),
          within(listenEvent.createdAt),
          type === "play_start" ? isFirstPlayOfVisit() : undefined,
          notSampleMessage(campaignRecipient.id),
        ),
      )
      .groupBy(...ofLink);

  const inCatalog = (type: "play_start" | "download"): Promise<Deed[]> =>
    db()
      .select({ ...inCatalogOf, title: track.title, at: newest(catalogEvent.createdAt) })
      .from(catalogSession)
      .innerJoin(
        catalogEvent,
        and(
          eq(catalogEvent.workspaceId, catalogSession.workspaceId),
          eq(catalogEvent.catalogSessionId, catalogSession.id),
        ),
      )
      .innerJoin(
        catalogLink,
        and(
          eq(catalogLink.workspaceId, catalogSession.workspaceId),
          eq(catalogLink.id, catalogSession.catalogLinkId),
        ),
      )
      .innerJoin(contact, eq(contact.id, catalogLink.contactId))
      .innerJoin(track, eq(track.id, catalogEvent.trackId))
      .where(
        and(
          eq(catalogSession.workspaceId, workspaceId),
          gte(catalogSession.lastSeenAt, after),
          eq(catalogEvent.type, type),
          within(catalogEvent.createdAt),
          type === "play_start" ? isFirstCatalogPlay() : undefined,
          eq(contact.isSample, false),
        ),
      )
      .groupBy(...ofCatalog);

  // One row has the tap on "Will you play it?" and the comment after it, so what
  // counts is when it last changed, as on Home. Deleting a contact changes it too.
  const commented: Promise<Deed[]> = db()
    .select({ ...onLink, at: newest(feedback.updatedAt) })
    .from(feedback)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, feedback.workspaceId),
        eq(listenLink.id, feedback.listenLinkId),
      ),
    )
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .innerJoin(campaign, campaignOfRecipient)
    .leftJoin(track, trackOfCampaign)
    .leftJoin(release, releaseOfCampaign)
    .leftJoin(contact, contactOfRecipient)
    .where(
      and(
        eq(feedback.workspaceId, workspaceId),
        within(feedback.updatedAt),
        isNotNull(campaignRecipient.contactId),
        notSampleMessage(campaignRecipient.id),
      ),
    )
    .groupBy(...ofLink);

  const replied: Promise<Deed[]> = db()
    .select({ ...onLink, at: newest(reply.createdAt) })
    .from(reply)
    .innerJoin(
      message,
      and(eq(message.workspaceId, reply.workspaceId), eq(message.id, reply.messageId)),
    )
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .innerJoin(campaign, campaignOfRecipient)
    .leftJoin(track, trackOfCampaign)
    .leftJoin(release, releaseOfCampaign)
    .leftJoin(contact, contactOfRecipient)
    .where(
      and(
        eq(reply.workspaceId, workspaceId),
        // The artist typed the others in.
        eq(reply.source, "imap"),
        // When LinkTrack found it: the email itself may be older.
        within(reply.createdAt),
        notSampleMessage(campaignRecipient.id),
      ),
    )
    .groupBy(...ofLink);

  // The catalog keeps only the time of the last answer, so a changed one counts.
  const answeredInCatalog: Promise<Deed[]> = db()
    .select({ ...inCatalogOf, title: track.title, at: newest(catalogLinkTrack.answeredAt) })
    .from(catalogLinkTrack)
    .innerJoin(
      catalogLink,
      and(
        eq(catalogLink.workspaceId, catalogLinkTrack.workspaceId),
        eq(catalogLink.id, catalogLinkTrack.catalogLinkId),
      ),
    )
    .innerJoin(contact, eq(contact.id, catalogLink.contactId))
    .innerJoin(track, eq(track.id, catalogLinkTrack.trackId))
    .where(
      and(
        eq(catalogLinkTrack.workspaceId, workspaceId),
        within(catalogLinkTrack.answeredAt),
        eq(contact.isSample, false),
      ),
    )
    .groupBy(...ofCatalog);

  const count = async (onLinks: Promise<Deed[]>[], inCatalog: Promise<Deed[]>) => {
    const [links, catalog] = await Promise.all([Promise.all(onLinks), inCatalog]);
    return { byLink: links.flat(), inCatalog: catalog };
  };
  const notTold = (deed: Deed) => !toldByBell.has(pairOf(deed));
  const [plays, answers, downloads] = await Promise.all([
    count([onLinks("play_start")], inCatalog("play_start")),
    count([commented, replied], answeredInCatalog),
    count([onLinks("download")], inCatalog("download")),
  ]);
  return {
    plays: countDeeds({
      byLink: plays.byLink.filter(notTold),
      inCatalog: plays.inCatalog.filter(notTold),
    }),
    answers: countDeeds(answers),
    downloads: countDeeds(downloads),
  };
}
