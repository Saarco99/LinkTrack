import "server-only";
import { and, eq, gt, gte, isNotNull, lt, lte, notExists, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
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
  reply,
} from "@/server/db/schema";
import type { ARTIST_KINDS, PeopleCount } from "@/server/domain/phone-news";
import { isFirstPlayOfVisit } from "./first-play";
import { notSampleMessage } from "./sample-data";

/** After the first moment, up to and with the second one. */
export interface NewsWindow {
  after: Date;
  until: Date;
}

type Person = { person: string };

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

/**
 * How many people played, answered or downloaded something in private: by a
 * campaign's listening links and in the catalog. Counted by the rules of every
 * other number: a play is a visit's first `play_start`, which is there only
 * after more than 5 seconds of real sound, and sample data is not real. The
 * artist's own visits and robots never get this far (ADR-0002).
 */
export async function peopleSince(
  workspaceId: string,
  { after, until }: NewsWindow,
): Promise<Record<(typeof ARTIST_KINDS)[number], PeopleCount>> {
  const within = (moment: AnyPgColumn) => and(gt(moment, after), lte(moment, until));
  // Somebody who was deleted from the contacts is still one person.
  const recipient = sql<string>`coalesce(${campaignRecipient.contactId}, ${campaignRecipient.id})`;

  const onLinks = (type: "play_start" | "download"): Promise<Person[]> =>
    db()
      .selectDistinct({ person: recipient })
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
      .where(
        and(
          eq(listenEvent.workspaceId, workspaceId),
          eq(listenEvent.type, type),
          within(listenEvent.createdAt),
          type === "play_start" ? isFirstPlayOfVisit() : undefined,
          notSampleMessage(campaignRecipient.id),
        ),
      );

  const inCatalog = (type: "play_start" | "download"): Promise<Person[]> =>
    db()
      .selectDistinct({ person: catalogLink.contactId })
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
      .where(
        and(
          eq(catalogSession.workspaceId, workspaceId),
          gte(catalogSession.lastSeenAt, after),
          eq(catalogEvent.type, type),
          within(catalogEvent.createdAt),
          type === "play_start" ? isFirstCatalogPlay() : undefined,
          eq(contact.isSample, false),
        ),
      );

  // One row has the tap on "Will you play it?" and the comment after it, so what
  // counts is when it last changed, as on Home. Deleting a contact changes it too.
  const commented: Promise<Person[]> = db()
    .selectDistinct({ person: recipient })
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
    .where(
      and(
        eq(feedback.workspaceId, workspaceId),
        within(feedback.updatedAt),
        isNotNull(campaignRecipient.contactId),
        notSampleMessage(campaignRecipient.id),
      ),
    );

  const replied: Promise<Person[]> = db()
    .selectDistinct({ person: recipient })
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
    .where(
      and(
        eq(reply.workspaceId, workspaceId),
        // The artist typed the others in.
        eq(reply.source, "imap"),
        // When LinkTrack found it: the email itself may be older.
        within(reply.createdAt),
        notSampleMessage(campaignRecipient.id),
      ),
    );

  // The catalog keeps only the time of the last answer, so a changed one counts.
  const answeredInCatalog: Promise<Person[]> = db()
    .selectDistinct({ person: catalogLink.contactId })
    .from(catalogLinkTrack)
    .innerJoin(
      catalogLink,
      and(
        eq(catalogLink.workspaceId, catalogLinkTrack.workspaceId),
        eq(catalogLink.id, catalogLinkTrack.catalogLinkId),
      ),
    )
    .innerJoin(contact, eq(contact.id, catalogLink.contactId))
    .where(
      and(
        eq(catalogLinkTrack.workspaceId, workspaceId),
        within(catalogLinkTrack.answeredAt),
        eq(contact.isSample, false),
      ),
    );

  const count = async (
    onLink: Promise<Person[]>[],
    catalogRows: Promise<Person[]>,
  ): Promise<PeopleCount> => {
    const [links, catalog] = await Promise.all([Promise.all(onLink), catalogRows]);
    const byLink = links.flat();
    const people = new Set([...byLink, ...catalog].map(({ person }) => person)).size;
    return { people, onlyInCatalog: people > 0 && byLink.length === 0 };
  };
  const [plays, answers, downloads] = await Promise.all([
    count([onLinks("play_start")], inCatalog("play_start")),
    count([commented, replied], answeredInCatalog),
    count([onLinks("download")], inCatalog("download")),
  ]);
  return { plays, answers, downloads };
}
