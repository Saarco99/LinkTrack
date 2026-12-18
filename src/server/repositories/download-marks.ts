import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import {
  campaignRecipient,
  contact,
  downloadMark,
  listenLink,
  track,
  watermarkKey,
  workspace,
} from "@/server/db/schema";

/** The size audiowmark fixes for both its marks and its keys: 128 bits. */
const MARK_BYTES = 16;
const KEY_BYTES = 16;

export interface DownloadMark {
  id: string;
  /** Lowercase hex. Identifies a person's copy, so it never goes into a log. */
  mark: string;
}

/**
 * The mark in this link's downloads of this track, made on first use. One row
 * per link and track, so every download by one person carries the same mark.
 */
export async function ensureDownloadMark(
  workspaceId: string,
  listenLinkId: string,
  trackId: string,
): Promise<DownloadMark> {
  await db()
    .insert(downloadMark)
    .values({
      workspaceId,
      listenLinkId,
      trackId,
      mark: randomBytes(MARK_BYTES).toString("hex"),
    })
    .onConflictDoNothing({ target: [downloadMark.listenLinkId, downloadMark.trackId] });
  const [row] = await db()
    .select({ id: downloadMark.id, mark: downloadMark.mark })
    .from(downloadMark)
    .where(
      and(
        eq(downloadMark.workspaceId, workspaceId),
        eq(downloadMark.listenLinkId, listenLinkId),
        eq(downloadMark.trackId, trackId),
      ),
    );
  if (!row) throw new Error("download mark is missing after insert");
  return row;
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
  return db()
    .select({
      trackId: track.id,
      trackTitle: track.title,
      trackVersion: track.version,
      recipientName: sql<
        string | null
      >`coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot})`,
      contactId: contact.id,
      firstDownloadedAt: downloadMark.firstDownloadedAt,
    })
    .from(downloadMark)
    .innerJoin(
      track,
      and(eq(track.workspaceId, downloadMark.workspaceId), eq(track.id, downloadMark.trackId)),
    )
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, downloadMark.workspaceId),
        eq(listenLink.id, downloadMark.listenLinkId),
      ),
    )
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .leftJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .where(and(eq(downloadMark.workspaceId, workspaceId), inArray(downloadMark.mark, [...marks])))
    .orderBy(asc(downloadMark.createdAt));
}

/** The artist's time zone, to show when a copy was first downloaded. */
export async function getWorkspaceTimeZone(workspaceId: string): Promise<string> {
  const [row] = await db()
    .select({ timeZone: workspace.timezone })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return row?.timeZone ?? "UTC";
}
