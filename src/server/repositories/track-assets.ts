import "server-only";
import { and, asc, desc, eq, exists, inArray, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { encrypt } from "@/server/crypto/encryption";
import { db, type Database } from "@/server/db/client";
import { track, trackAsset } from "@/server/db/schema";
import type { TrackAssetKind, TrackAssetPurpose } from "@/server/domain/track-assets";
import { removeAudioOf, type RemoveAudioResult } from "./audio-removal";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Transaction;

/** The kinds `{{soundcloud_link}}` can open. */
const SOUNDCLOUD_KINDS: TrackAssetKind[] = ["soundcloud_secret", "soundcloud_public"];

function soundCloudAssetOf(
  workspaceId: AnyColumn | string,
  trackId: AnyColumn | string,
): SQL | undefined {
  return and(
    eq(trackAsset.workspaceId, workspaceId),
    eq(trackAsset.trackId, trackId),
    inArray(trackAsset.kind, SOUNDCLOUD_KINDS),
  );
}

/** Whether a track (given by columns of the outer query) has a SoundCloud link. */
export function hasSoundCloudLinkSql(workspaceId: AnyColumn, trackId: AnyColumn): SQL<boolean> {
  return sql<boolean>`${exists(
    db()
      .select({ one: sql`1` })
      .from(trackAsset)
      .where(soundCloudAssetOf(workspaceId, trackId)),
  )}`;
}

export async function trackHasSoundCloudLink(
  workspaceId: string,
  trackId: string,
  executor: Executor = db(),
): Promise<boolean> {
  const [row] = await executor
    .select({ id: trackAsset.id })
    .from(trackAsset)
    .where(soundCloudAssetOf(workspaceId, trackId))
    .limit(1);
  return row !== undefined;
}

/**
 * The SoundCloud link `{{soundcloud_link}}` opens, still encrypted. The
 * private (secret) link comes first, since the track is unreleased; then the
 * primary stream, then the oldest.
 */
export async function getSoundCloudLinkAsset(
  workspaceId: string,
  trackId: string,
): Promise<{ urlEncrypted: string } | null> {
  const [row] = await db()
    .select({ urlEncrypted: trackAsset.urlEncrypted })
    .from(trackAsset)
    .where(soundCloudAssetOf(workspaceId, trackId))
    .orderBy(
      sql`${trackAsset.kind} = 'soundcloud_secret' desc`,
      desc(trackAsset.isPrimary),
      asc(trackAsset.createdAt),
    )
    .limit(1);
  return row ?? null;
}

/** What the UI may see. The URL itself never leaves the server. */
export interface TrackAssetView {
  id: string;
  kind: TrackAssetKind;
  purpose: TrackAssetPurpose;
  display: string;
  isPrimary: boolean;
  lastCheckResult: "ok" | "not_audio" | "unreachable" | null;
}

export interface NewTrackAsset {
  kind: TrackAssetKind;
  purpose: TrackAssetPurpose;
  url: string;
  display: string;
  soundcloudTrackId?: string;
}

/**
 * Locks the track row, so changes to one track's assets run one at a time and
 * the "one primary stream" rule never races. Also proves the track belongs to
 * the workspace.
 */
async function lockTrack(tx: Transaction, workspaceId: string, trackId: string) {
  const [row] = await tx
    .select({ id: track.id })
    .from(track)
    // The sample track takes no links: it is removed as a whole, and must hold nothing real.
    .where(
      and(eq(track.workspaceId, workspaceId), eq(track.id, trackId), eq(track.isSample, false)),
    )
    .for("update");
  return row !== undefined;
}

async function findAsset(tx: Executor, workspaceId: string, assetId: string) {
  const [row] = await tx
    .select({
      trackId: trackAsset.trackId,
      purpose: trackAsset.purpose,
      isPrimary: trackAsset.isPrimary,
    })
    .from(trackAsset)
    .where(and(eq(trackAsset.workspaceId, workspaceId), eq(trackAsset.id, assetId)));
  return row;
}

/** The track a link belongs to, or null when it is not the workspace's. */
export async function trackOfAsset(workspaceId: string, assetId: string): Promise<string | null> {
  return (await findAsset(db(), workspaceId, assetId))?.trackId ?? null;
}

export async function listTrackAssets(
  workspaceId: string,
  trackId: string,
): Promise<TrackAssetView[]> {
  return db()
    .select({
      id: trackAsset.id,
      kind: trackAsset.kind,
      purpose: trackAsset.purpose,
      display: trackAsset.urlDisplay,
      isPrimary: trackAsset.isPrimary,
      lastCheckResult: trackAsset.lastCheckResult,
    })
    .from(trackAsset)
    .where(and(eq(trackAsset.workspaceId, workspaceId), eq(trackAsset.trackId, trackId)))
    .orderBy(asc(trackAsset.createdAt));
}

/**
 * Encrypts the URL before it reaches the database. The first stream asset of a
 * track becomes its primary one. Returns null when the track is not in the
 * workspace.
 */
export async function insertTrackAsset(
  workspaceId: string,
  trackId: string,
  asset: NewTrackAsset,
): Promise<{ id: string } | null> {
  return db().transaction(async (tx) => {
    if (!(await lockTrack(tx, workspaceId, trackId))) return null;
    const [primary] = await tx
      .select({ id: trackAsset.id })
      .from(trackAsset)
      .where(
        and(
          eq(trackAsset.workspaceId, workspaceId),
          eq(trackAsset.trackId, trackId),
          eq(trackAsset.purpose, "stream"),
          eq(trackAsset.isPrimary, true),
        ),
      );
    const [row] = await tx
      .insert(trackAsset)
      .values({
        workspaceId,
        trackId,
        kind: asset.kind,
        purpose: asset.purpose,
        urlEncrypted: encrypt("asset-url", asset.url),
        urlDisplay: asset.display,
        soundcloudTrackId: asset.soundcloudTrackId ?? null,
        isPrimary: asset.purpose === "stream" && primary === undefined,
      })
      .returning({ id: trackAsset.id });
    return row ?? null;
  });
}

/**
 * Removing the primary stream promotes the oldest remaining stream asset. The
 * last thing to play is asked about first while messages wait (`removeAudioOf`).
 */
export async function deleteTrackAsset(
  workspaceId: string,
  assetId: string,
  agreedPeople = 0,
): Promise<RemoveAudioResult> {
  const found = await findAsset(db(), workspaceId, assetId);
  if (!found) return { ok: false, error: "not_found" };
  const result = await removeAudioOf(workspaceId, found.trackId, agreedPeople, async (tx) => {
    // Read again under the track's lock: which link plays may have changed.
    const asset = await findAsset(tx, workspaceId, assetId);
    if (!asset) return null;
    await tx
      .delete(trackAsset)
      .where(and(eq(trackAsset.workspaceId, workspaceId), eq(trackAsset.id, assetId)));
    if (asset.isPrimary) {
      const [next] = await tx
        .select({ id: trackAsset.id })
        .from(trackAsset)
        .where(
          and(
            eq(trackAsset.workspaceId, workspaceId),
            eq(trackAsset.trackId, asset.trackId),
            eq(trackAsset.purpose, "stream"),
          ),
        )
        .orderBy(asc(trackAsset.createdAt))
        .limit(1);
      if (next)
        await tx.update(trackAsset).set({ isPrimary: true }).where(eq(trackAsset.id, next.id));
    }
    return assetId;
  });
  return result.ok ? { ok: true } : result;
}

/** Only stream assets can be primary. False when not found or not a stream. */
export async function makePrimaryTrackAsset(
  workspaceId: string,
  assetId: string,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const asset = await findAsset(tx, workspaceId, assetId);
    if (!asset || asset.purpose !== "stream") return false;
    if (!(await lockTrack(tx, workspaceId, asset.trackId))) return false;
    // Clear first: the unique index on the primary stream is checked per statement.
    await tx
      .update(trackAsset)
      .set({ isPrimary: false })
      .where(
        and(
          eq(trackAsset.workspaceId, workspaceId),
          eq(trackAsset.trackId, asset.trackId),
          eq(trackAsset.isPrimary, true),
        ),
      );
    await tx
      .update(trackAsset)
      .set({ isPrimary: true })
      .where(and(eq(trackAsset.workspaceId, workspaceId), eq(trackAsset.id, assetId)));
    return true;
  });
}
