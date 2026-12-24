import "server-only";
import { and, arrayOverlaps, asc, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  campaignRecipient,
  catalog,
  catalogFormerToken,
  catalogLink,
  catalogTrack,
  contact,
  listenLink,
  track,
  trackAsset,
  trackAudio,
  trackReleaseLink,
} from "@/server/db/schema";
import {
  catalogWordsSchema,
  type AudienceChoice,
  type CatalogDownload,
  type CatalogSettingsInput,
  type CatalogWords,
  type ContactTier,
} from "@/server/domain/catalog";
import type { Executor } from "./messages";
import { trackColumn, trackHasAudio } from "./releases";

export interface CatalogTrackView {
  trackId: string;
  title: string;
  version: string | null;
  artistDisplay: string | null;
  status: "unreleased" | "scheduled" | "released";
  bpm: number | null;
  musicalKey: string | null;
  genre: string | null;
  durationSeconds: number | null;
  /** The uploaded file's length, for a track with no length of its own. */
  fileDurationMs: number | null;
  artworkUrl: string | null;
  isArchived: boolean;
  hasAudio: boolean;
  /** On the person's page (trackOnCatalogPage). */
  onPage: boolean;
  /** An upload or a download link: without one, a download setting changes nothing on the page. */
  hasDownloadFile: boolean;
  /** Out (release day): no player file, no download. */
  out: boolean;
  /** Store buttons from Release day: an out track with some shows them instead of the player. */
  hasStoreLinks: boolean;
  download: CatalogDownload;
  addedAt: Date;
}

export interface StoredCatalog extends AudienceChoice {
  inEmails: boolean;
  words: CatalogWords;
  /** In the artist's order. */
  tracks: CatalogTrackView[];
}

const ofWorkspace = (workspaceId: string) => eq(catalogTrack.workspaceId, workspaceId);

/**
 * The tracks of a catalog that the person's page shows: archived and silent
 * ones stay out of sight. The editor's preview reads the same rule.
 */
export const trackOnCatalogPage = sql<boolean>`(${track.archivedAt} is null and ${trackHasAudio})`;

/** The same test as the catalog page's download (services/catalog-page.ts). */
const trackHasDownloadFile = sql<boolean>`(
  exists (
    select 1 from ${trackAudio}
    where ${trackAudio.workspaceId} = ${trackColumn("workspace_id")}
      and ${trackAudio.trackId} = ${trackColumn("id")}
  ) or exists (
    select 1 from ${trackAsset}
    where ${trackAsset.workspaceId} = ${trackColumn("workspace_id")}
      and ${trackAsset.trackId} = ${trackColumn("id")}
      and ${trackAsset.purpose} = 'download'
  )
)`;
const trackIsOut = sql<boolean>`${track.releasedAt} is not null`;
const trackHasStoreLinks = sql<boolean>`exists (
  select 1 from ${trackReleaseLink}
  where ${trackReleaseLink.workspaceId} = ${trackColumn("workspace_id")}
    and ${trackReleaseLink.trackId} = ${trackColumn("id")}
)`;
const trackFileDurationMs = sql<number | null>`(
  select ${trackAudio.durationMs} from ${trackAudio}
  where ${trackAudio.workspaceId} = ${trackColumn("workspace_id")}
    and ${trackAudio.trackId} = ${trackColumn("id")}
)`;

/** What the editor shows of a track, and its preview of the page. */
const trackFacts = {
  trackId: track.id,
  title: track.title,
  version: track.version,
  artistDisplay: track.artistDisplay,
  status: track.status,
  bpm: track.bpm,
  musicalKey: track.musicalKey,
  genre: track.genre,
  durationSeconds: track.durationSeconds,
  fileDurationMs: trackFileDurationMs,
  artworkUrl: track.artworkUrl,
  hasAudio: trackHasAudio,
  onPage: trackOnCatalogPage,
  hasDownloadFile: trackHasDownloadFile,
  out: trackIsOut,
  hasStoreLinks: trackHasStoreLinks,
};

/** The artist's catalog, whether or not the plan shows it now; defaults before the first save. */
export async function getCatalog(workspaceId: string): Promise<StoredCatalog> {
  const [[row], tracks] = await Promise.all([
    db().select().from(catalog).where(eq(catalog.workspaceId, workspaceId)),
    listCatalogTracks(workspaceId),
  ]);
  const words = catalogWordsSchema.safeParse(row?.words ?? {});
  return {
    inEmails: row?.inEmails ?? false,
    audience: row?.audience ?? "everyone",
    lists: row?.audienceLists ?? [],
    tiers: row?.audienceTiers ?? [],
    words: words.success ? words.data : {},
    tracks,
  };
}

export async function listCatalogTracks(workspaceId: string): Promise<CatalogTrackView[]> {
  return db()
    .select({
      ...trackFacts,
      isArchived: sql<boolean>`${track.archivedAt} is not null`,
      download: catalogTrack.download,
      addedAt: catalogTrack.addedAt,
    })
    .from(catalogTrack)
    .innerJoin(
      track,
      and(eq(track.workspaceId, catalogTrack.workspaceId), eq(track.id, catalogTrack.trackId)),
    )
    .where(ofWorkspace(workspaceId))
    .orderBy(asc(catalogTrack.position));
}

export type CatalogCandidate = Omit<CatalogTrackView, "download" | "addedAt">;

/** The tracks the artist can add: their own, not archived, never the sample. */
export async function listCatalogCandidates(workspaceId: string): Promise<CatalogCandidate[]> {
  return db()
    .select({ ...trackFacts, isArchived: sql<boolean>`false` })
    .from(track)
    .where(
      and(eq(track.workspaceId, workspaceId), eq(track.isSample, false), isNull(track.archivedAt)),
    )
    .orderBy(asc(sql`lower(${track.title})`), asc(track.id));
}

export type SaveCatalogResult = { ok: true } | { ok: false; error: "track_unavailable" };

/**
 * Replaces the settings and the track list. A track already in keeps the day
 * it was added, so "New" stays honest; one that leaves keeps its numbers.
 */
export async function saveCatalog(
  workspaceId: string,
  input: CatalogSettingsInput,
  now: Date,
): Promise<SaveCatalogResult> {
  return db().transaction(async (tx) => {
    const ids = input.tracks.map((item) => item.trackId);
    // Locked, so two saves replace the list one after the other.
    await tx
      .insert(catalog)
      .values({ workspaceId })
      .onConflictDoNothing({ target: catalog.workspaceId });
    await tx
      .select({ id: catalog.workspaceId })
      .from(catalog)
      .where(eq(catalog.workspaceId, workspaceId))
      .for("update");
    const before = await tx
      .select({ trackId: catalogTrack.trackId, addedAt: catalogTrack.addedAt })
      .from(catalogTrack)
      .where(ofWorkspace(workspaceId));
    const kept = new Map(before.map((row) => [row.trackId, row.addedAt]));
    if (ids.length > 0) {
      // The workspace's own tracks, not the sample; an archived or silent one
      // only if it was in already, so the artist can still save the rest.
      const keptIds = [...kept.keys()];
      const usable = await tx
        .select({ id: track.id })
        .from(track)
        .where(
          and(
            eq(track.workspaceId, workspaceId),
            inArray(track.id, ids),
            eq(track.isSample, false),
            keptIds.length > 0
              ? or(trackOnCatalogPage, inArray(track.id, keptIds))
              : trackOnCatalogPage,
          ),
        );
      if (usable.length !== ids.length) return { ok: false, error: "track_unavailable" };
    }
    await tx
      .update(catalog)
      .set({
        inEmails: input.inEmails,
        audience: input.audience,
        audienceLists: input.lists,
        audienceTiers: input.tiers,
        words: input.words,
        updatedAt: now,
      })
      .where(eq(catalog.workspaceId, workspaceId));
    await tx.delete(catalogTrack).where(ofWorkspace(workspaceId));
    if (input.tracks.length > 0) {
      await tx.insert(catalogTrack).values(
        input.tracks.map((item, index) => ({
          workspaceId,
          trackId: item.trackId,
          position: index + 1,
          download: item.download,
          addedAt: kept.get(item.trackId) ?? now,
        })),
      );
    }
    return { ok: true };
  });
}

export interface CatalogLinkRow {
  id: string;
  workspaceId: string;
  contactId: string;
  tokenHash: string | null;
  tokenEncrypted: string | null;
  turnedOffAt: Date | null;
  endsAt: Date | null;
  lastVisitAt: Date | null;
  firstViewedAt: Date | null;
  lastActivityAt: Date | null;
  sessions: number;
  plays: number;
  downloads: number;
}

const linkColumns = {
  id: catalogLink.id,
  workspaceId: catalogLink.workspaceId,
  contactId: catalogLink.contactId,
  tokenHash: catalogLink.tokenHash,
  tokenEncrypted: catalogLink.tokenEncrypted,
  turnedOffAt: catalogLink.turnedOffAt,
  endsAt: catalogLink.endsAt,
  lastVisitAt: catalogLink.lastVisitAt,
  firstViewedAt: catalogLink.firstViewedAt,
  lastActivityAt: catalogLink.lastActivityAt,
  sessions: catalogLink.sessions,
  plays: catalogLink.plays,
  downloads: catalogLink.downloads,
};

/** Any workspace: the token is the only key a visitor has. */
export async function findCatalogLinkByTokenHash(
  tokenHash: string,
): Promise<CatalogLinkRow | null> {
  const [row] = await db()
    .select(linkColumns)
    .from(catalogLink)
    .where(eq(catalogLink.tokenHash, tokenHash));
  return row ?? null;
}

/**
 * Whose link this is or was, for the opt-out: also a replaced link and one of
 * a contact merged into this one. Any workspace, as above.
 */
export async function findCatalogTokenOwner(
  tokenHash: string,
): Promise<{ workspaceId: string; contactId: string; tokenHash: string | null } | null> {
  const [row] = await union(
    db()
      .select({
        workspaceId: catalogLink.workspaceId,
        contactId: catalogLink.contactId,
        tokenHash: catalogLink.tokenHash,
      })
      .from(catalogLink)
      .where(eq(catalogLink.tokenHash, tokenHash)),
    db()
      .select({
        workspaceId: catalogFormerToken.workspaceId,
        contactId: catalogFormerToken.contactId,
        tokenHash: catalogFormerToken.tokenHash,
      })
      .from(catalogFormerToken)
      .where(eq(catalogFormerToken.tokenHash, tokenHash)),
  );
  return row ?? null;
}

/**
 * The hashes of every catalog token this contact was ever given, the current
 * one included. The link is locked, so that no message can go out with a token
 * this did not see; the caller holds the contact's row.
 */
export async function lockCatalogTokens(
  tx: Executor,
  workspaceId: string,
  contactId: string,
): Promise<string[]> {
  const [link] = await tx
    .select({ tokenHash: catalogLink.tokenHash })
    .from(catalogLink)
    .where(and(eq(catalogLink.workspaceId, workspaceId), eq(catalogLink.contactId, contactId)))
    .for("update");
  const former = await tx
    .select({ tokenHash: catalogFormerToken.tokenHash })
    .from(catalogFormerToken)
    .where(
      and(
        eq(catalogFormerToken.workspaceId, workspaceId),
        eq(catalogFormerToken.contactId, contactId),
      ),
    );
  return [link?.tokenHash ?? null, ...former.map((row) => row.tokenHash)].filter(
    (hash) => hash !== null,
  );
}

/** Closes the contact's link for good; from then on its token can only opt them out. */
export async function retireCatalogToken(workspaceId: string, contactId: string): Promise<void> {
  await db().transaction(async (tx) => {
    // The contact first, as an erasure and a merge do, so they take turns.
    const [person] = await tx
      .select({ id: contact.id })
      .from(contact)
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)))
      .for("key share");
    if (!person) return;
    const kept = await keepFormerTokens(tx, workspaceId, contactId, contactId);
    if (kept.length === 0) return;
    await tx
      .update(catalogLink)
      .set({ tokenHash: null, tokenEncrypted: null, tokenIssuedAt: null })
      .where(
        and(
          eq(catalogLink.workspaceId, workspaceId),
          eq(catalogLink.contactId, contactId),
          // Not one that a message got just now, for someone who had no link yet.
          inArray(catalogLink.tokenHash, kept),
        ),
      );
  });
}

/**
 * Lets every catalog token of one contact opt out another: the one they are
 * merged into. Returns the hashes of those tokens.
 */
export async function keepFormerTokens(
  tx: Executor,
  workspaceId: string,
  fromContactId: string,
  toContactId: string,
): Promise<string[]> {
  const hashes = await lockCatalogTokens(tx, workspaceId, fromContactId);
  if (hashes.length === 0) return hashes;
  await tx
    .insert(catalogFormerToken)
    .values(hashes.map((tokenHash) => ({ tokenHash, workspaceId, contactId: toContactId })))
    .onConflictDoUpdate({
      target: catalogFormerToken.tokenHash,
      set: { contactId: toContactId },
    });
  return hashes;
}

export async function getCatalogLinkOfContact(
  workspaceId: string,
  contactId: string,
): Promise<CatalogLinkRow | null> {
  const [row] = await db()
    .select(linkColumns)
    .from(catalogLink)
    .where(and(eq(catalogLink.workspaceId, workspaceId), eq(catalogLink.contactId, contactId)));
  return row ?? null;
}

/** The contact's row, made on first need. The contact must be the workspace's. */
export async function ensureCatalogLinkRow(
  workspaceId: string,
  contactId: string,
): Promise<CatalogLinkRow> {
  await db()
    .insert(catalogLink)
    .values({ workspaceId, contactId })
    .onConflictDoNothing({ target: catalogLink.contactId });
  const row = await getCatalogLinkOfContact(workspaceId, contactId);
  if (!row) throw new Error("catalog link is missing after insert");
  return row;
}

/** Keeps a token for a link that has none; false when another request was first. */
export async function storeCatalogToken(
  workspaceId: string,
  linkId: string,
  token: { hash: string; encrypted: string; issuedAt: Date },
): Promise<boolean> {
  const updated = await db()
    .update(catalogLink)
    .set({ tokenHash: token.hash, tokenEncrypted: token.encrypted, tokenIssuedAt: token.issuedAt })
    .where(
      and(
        eq(catalogLink.workspaceId, workspaceId),
        eq(catalogLink.id, linkId),
        isNull(catalogLink.tokenHash),
      ),
    )
    .returning({ id: catalogLink.id });
  return updated.length > 0;
}

export async function updateCatalogLink(
  workspaceId: string,
  contactId: string,
  change: Partial<{
    turnedOffAt: Date | null;
    endsAt: Date | null;
  }>,
): Promise<void> {
  await db()
    .update(catalogLink)
    .set(change)
    .where(and(eq(catalogLink.workspaceId, workspaceId), eq(catalogLink.contactId, contactId)));
}

export interface CatalogContactFacts {
  tags: string[];
  tier: ContactTier | null;
  isArchived: boolean;
}

/** What decides whether these contacts get the catalog, for the workspace's own contacts only. */
export async function getCatalogContactFacts(
  workspaceId: string,
  contactIds: readonly string[],
): Promise<Map<string, CatalogContactFacts>> {
  if (contactIds.length === 0) return new Map();
  const rows = await db()
    .select({
      id: contact.id,
      tags: contact.tags,
      tier: contact.tier,
      isArchived: sql<boolean>`${contact.archivedAt} is not null`,
    })
    .from(contact)
    .where(
      and(eq(contact.workspaceId, workspaceId), inArray(contact.id, [...new Set(contactIds)])),
    );
  return new Map(rows.map(({ id, ...facts }) => [id, facts]));
}

/** The contacts' catalog rows, for turned-off and end-date checks. */
export async function listCatalogLinksOf(
  workspaceId: string,
  contactIds: readonly string[],
): Promise<Map<string, CatalogLinkRow>> {
  if (contactIds.length === 0) return new Map();
  const rows = await db()
    .select(linkColumns)
    .from(catalogLink)
    .where(
      and(
        eq(catalogLink.workspaceId, workspaceId),
        inArray(catalogLink.contactId, [...new Set(contactIds)]),
      ),
    );
  return new Map(rows.map((row) => [row.contactId, row]));
}

/** How many active, real contacts the choice reaches, for the editor's note. */
export async function countCatalogAudience(
  workspaceId: string,
  choice: AudienceChoice,
): Promise<number> {
  const active = and(
    eq(contact.workspaceId, workspaceId),
    isNull(contact.archivedAt),
    eq(contact.isSample, false),
  );
  const chosen =
    choice.audience === "everyone"
      ? active
      : and(
          active,
          or(
            choice.lists.length > 0 ? arrayOverlaps(contact.tags, [...choice.lists]) : sql`false`,
            choice.tiers.length > 0 ? inArray(contact.tier, [...choice.tiers]) : sql`false`,
          ),
        );
  const [row] = await db().select({ count: count() }).from(contact).where(chosen);
  return row?.count ?? 0;
}

/** The contact a listening link was sent to; null once the contact is erased. */
export async function getContactOfListenLink(
  workspaceId: string,
  listenLinkId: string,
): Promise<string | null> {
  const [row] = await db()
    .select({ contactId: campaignRecipient.contactId })
    .from(listenLink)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
  return row?.contactId ?? null;
}
