import "server-only";
import { randomBytes, randomInt } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import {
  campaignRecipient,
  catalogLink,
  contact,
  downloadMark,
  listenLink,
  markPlan,
  track,
  watermarkKey,
  workspace,
} from "@/server/db/schema";
import { packOutline, unpackOutline, type Outline } from "@/server/domain/leaks/alignment";
import { SHORT_MARK_BITS, shortMarkOf } from "@/server/domain/leaks/marking";

/** The size audiowmark fixes for both its marks and its keys: 128 bits. */
const MARK_BYTES = 16;
const KEY_BYTES = 16;

export interface DownloadMark {
  id: string;
  /** Lowercase hex. Identifies a person's copy, so it never goes into a log. */
  mark: string;
  /** The same for the few short windows of a track; unique in the workspace. */
  shortMark: string;
}

/** Whose copies: a campaign recipient's listening link, or a contact's catalog. */
export type MarkOwner = { listenLinkId: string } | { catalogLinkId: string };

/** Two people could draw the same short mark; then one of them draws again. */
const SHORT_MARK_DRAWS = 20;

/**
 * The mark in this link's downloads of this track, made on first use. One row
 * per link and track, so every download by one person carries the same mark.
 */
export async function ensureDownloadMark(
  workspaceId: string,
  owner: MarkOwner,
  trackId: string,
): Promise<DownloadMark> {
  const ownerColumn =
    "listenLinkId" in owner ? downloadMark.listenLinkId : downloadMark.catalogLinkId;
  const ownerId = "listenLinkId" in owner ? owner.listenLinkId : owner.catalogLinkId;
  await db()
    .insert(downloadMark)
    .values({
      workspaceId,
      ...owner,
      trackId,
      mark: randomBytes(MARK_BYTES).toString("hex"),
    })
    .onConflictDoNothing({ target: [ownerColumn, downloadMark.trackId] });
  const ofThisLink = and(
    eq(downloadMark.workspaceId, workspaceId),
    eq(ownerColumn, ownerId),
    eq(downloadMark.trackId, trackId),
  );
  for (let draw = 0; draw < SHORT_MARK_DRAWS; draw += 1) {
    const [row] = await db()
      .select({
        id: downloadMark.id,
        mark: downloadMark.mark,
        shortMark: downloadMark.shortMark,
      })
      .from(downloadMark)
      .where(ofThisLink);
    if (!row) throw new Error("download mark is missing after insert");
    if (row.shortMark !== null) return { ...row, shortMark: row.shortMark };
    const shortMark = shortMarkOf(randomInt(2 ** SHORT_MARK_BITS));
    await db()
      .update(downloadMark)
      .set({ shortMark })
      .where(
        and(
          ofThisLink,
          isNull(downloadMark.shortMark),
          sql`not exists (select 1 from ${downloadMark} taken where taken.workspace_id = ${workspaceId} and taken.short_mark = ${shortMark})`,
        ),
      );
  }
  throw new Error("no free short mark in this workspace");
}

/** Records that the marked file was really handed out. */
export async function recordMarkedDownload(
  workspaceId: string,
  markId: string,
  now: Date,
): Promise<void> {
  await db()
    .update(downloadMark)
    .set({
      firstDownloadedAt: sql`coalesce(${downloadMark.firstDownloadedAt}, ${now.toISOString()}::timestamptz)`,
      lastDownloadedAt: now,
    })
    .where(and(eq(downloadMark.workspaceId, workspaceId), eq(downloadMark.id, markId)));
}

/** The workspace's marking key as hex, made on first use and stored encrypted. */
export async function ensureWatermarkKey(workspaceId: string): Promise<string> {
  const stored = await readWatermarkKey(workspaceId);
  if (stored !== null) return stored;
  await db()
    .insert(watermarkKey)
    .values({
      workspaceId,
      keyEncrypted: encrypt("watermark-key", randomBytes(KEY_BYTES).toString("hex")),
    })
    .onConflictDoNothing({ target: watermarkKey.workspaceId });
  const key = await readWatermarkKey(workspaceId);
  if (key === null) throw new Error("watermark key is missing after insert");
  return key;
}

/** Null when the workspace has never marked a file. */
export async function readWatermarkKey(workspaceId: string): Promise<string | null> {
  const [row] = await db()
    .select({ keyEncrypted: watermarkKey.keyEncrypted })
    .from(watermarkKey)
    .where(eq(watermarkKey.workspaceId, workspaceId));
  return row ? decrypt("watermark-key", row.keyEncrypted) : null;
}

export interface MarkMatch {
  trackId: string;
  trackTitle: string;
  trackVersion: string | null;
  /** Null when the contact is no longer known. */
  recipientName: string | null;
  contactId: string | null;
  firstDownloadedAt: Date | null;
  /** Downloaded from the person's catalog page, not from a campaign. */
  fromCatalog: boolean;
}

/**
 * Whose copies these marks are, within this workspace only. A mark that is
 * not stored here gives nothing, which is also the answer for the random
 * patterns a clean file produces.
 */
export async function findMarkMatches(
  workspaceId: string,
  marks: readonly string[],
): Promise<MarkMatch[]> {
  if (marks.length === 0) return [];
  return matchesOf(workspaceId, inArray(downloadMark.mark, [...marks]));
}

/** The same for short marks, which count only on the track they were found in. */
export async function findShortMarkMatches(
  workspaceId: string,
  trackId: string,
  shortMarks: readonly string[],
): Promise<MarkMatch[]> {
  if (shortMarks.length === 0) return [];
  return matchesOf(
    workspaceId,
    eq(downloadMark.trackId, trackId),
    inArray(downloadMark.shortMark, [...shortMarks]),
  );
}

function matchesOf(workspaceId: string, ...conditions: SQL[]): Promise<MarkMatch[]> {
  return db()
    .select({
      trackId: track.id,
      trackTitle: track.title,
      trackVersion: track.version,
      recipientName: sql<
        string | null
      >`coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot})`,
      fromCatalog: sql<boolean>`${downloadMark.catalogLinkId} is not null`,
      contactId: contact.id,
      firstDownloadedAt: downloadMark.firstDownloadedAt,
    })
    .from(downloadMark)
    .innerJoin(
      track,
      and(eq(track.workspaceId, downloadMark.workspaceId), eq(track.id, downloadMark.trackId)),
    )
    .leftJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, downloadMark.workspaceId),
        eq(listenLink.id, downloadMark.listenLinkId),
      ),
    )
    .leftJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .leftJoin(
      catalogLink,
      and(
        eq(catalogLink.workspaceId, downloadMark.workspaceId),
        eq(catalogLink.id, downloadMark.catalogLinkId),
      ),
    )
    .leftJoin(
      contact,
      and(
        eq(contact.workspaceId, downloadMark.workspaceId),
        eq(contact.id, sql`coalesce(${campaignRecipient.contactId}, ${catalogLink.contactId})`),
      ),
    )
    .where(and(eq(downloadMark.workspaceId, workspaceId), ...conditions))
    .orderBy(asc(downloadMark.createdAt));
}

export interface StoredMarkPlan {
  trackId: string;
  seconds: number;
  sets: number[][];
  outline: Outline;
}

const planColumns = {
  trackId: markPlan.trackId,
  seconds: markPlan.seconds,
  sets: markPlan.sets,
  outline: markPlan.outline,
};

/** Where this audio file carries its short marks, or null before its first copy. */
export async function getMarkPlan(
  workspaceId: string,
  trackId: string,
  audio: string,
): Promise<StoredMarkPlan | null> {
  const [row] = await db()
    .select(planColumns)
    .from(markPlan)
    .where(
      and(
        eq(markPlan.workspaceId, workspaceId),
        eq(markPlan.trackId, trackId),
        eq(markPlan.audio, audio),
      ),
    );
  return row ? { ...row, outline: unpackOutline(row.outline) } : null;
}

/**
 * Keeps a plan and returns the one that counts: every copy of one file must
 * have its marks in the places that are stored, so the first plan stays.
 */
export async function keepMarkPlan(
  workspaceId: string,
  audio: string,
  plan: StoredMarkPlan,
): Promise<StoredMarkPlan> {
  await db()
    .insert(markPlan)
    .values({ workspaceId, audio, ...plan, outline: packOutline(plan.outline) })
    .onConflictDoNothing();
  const kept = await getMarkPlan(workspaceId, plan.trackId, audio);
  if (!kept) throw new Error("mark plan is missing after insert");
  return kept;
}

/** Every place in this workspace where a short mark could be, the newest first. */
export async function listMarkPlans(workspaceId: string): Promise<StoredMarkPlan[]> {
  const rows = await db()
    .select(planColumns)
    .from(markPlan)
    .where(eq(markPlan.workspaceId, workspaceId))
    .orderBy(desc(markPlan.createdAt));
  return rows.map((row) => ({ ...row, outline: unpackOutline(row.outline) }));
}

/** The artist's time zone, to show when a copy was first downloaded. */
export async function getWorkspaceTimeZone(workspaceId: string): Promise<string> {
  const [row] = await db()
    .select({ timeZone: workspace.timezone })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return row?.timeZone ?? "UTC";
}
