import "server-only";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import {
  auditLog,
  contact,
  soundcloudCheck,
  soundcloudConnection,
  soundcloudSignal,
  soundcloudTrackResult,
  track,
  trackAsset,
} from "@/server/db/schema";
import {
  checkAllowedAt,
  RESULTS_LIFETIME_MS,
  type SoundCloudCheckProblem,
  type SoundCloudCheckState,
  type SoundCloudSignalKind,
  type SoundCloudTrackState,
} from "@/server/domain/soundcloud-signals";

/*
 * Connect SoundCloud (docs/PROJECT_CONTEXT.md §3.1). Every query is scoped by
 * workspace, except the worker's claim and purge, which look across them.
 */

export interface SoundCloudTokenPair {
  accessToken: string;
  refreshToken: string;
}

const tokenPairSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
});

function sealTokens(tokens: SoundCloudTokenPair): string {
  return encrypt(
    "credentials",
    JSON.stringify({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }),
  );
}

/** What the pages may see: never a token. */
export interface SoundCloudConnectionView {
  status: "connected" | "revoked";
  username: string | null;
  profileUrl: string | null;
  checkRequestedAt: Date | null;
}

export async function getSoundCloudConnection(
  workspaceId: string,
): Promise<SoundCloudConnectionView | null> {
  const [row] = await db()
    .select({
      status: soundcloudConnection.status,
      username: soundcloudConnection.username,
      profileUrl: soundcloudConnection.profileUrl,
      checkRequestedAt: soundcloudConnection.checkRequestedAt,
    })
    .from(soundcloudConnection)
    .where(eq(soundcloudConnection.workspaceId, workspaceId));
  return row ?? null;
}

export interface SoundCloudGrant {
  accountUrn: string;
  profileUrl: string;
  tokensEncrypted: string;
  tokens: SoundCloudTokenPair;
  accessExpiresAt: Date;
}

/** The stored tokens of a connected account; throws when they cannot be read. */
export async function getSoundCloudGrant(workspaceId: string): Promise<SoundCloudGrant | null> {
  const [row] = await db()
    .select({
      accountUrn: soundcloudConnection.accountUrn,
      profileUrl: soundcloudConnection.profileUrl,
      tokensEncrypted: soundcloudConnection.tokensEncrypted,
      accessExpiresAt: soundcloudConnection.accessExpiresAt,
    })
    .from(soundcloudConnection)
    .where(
      and(
        eq(soundcloudConnection.workspaceId, workspaceId),
        eq(soundcloudConnection.status, "connected"),
      ),
    );
  if (!row?.accountUrn || !row.profileUrl || !row.tokensEncrypted || !row.accessExpiresAt) {
    return null;
  }
  return {
    accountUrn: row.accountUrn,
    profileUrl: row.profileUrl,
    tokensEncrypted: row.tokensEncrypted,
    tokens: tokenPairSchema.parse(JSON.parse(decrypt("credentials", row.tokensEncrypted))),
    accessExpiresAt: row.accessExpiresAt,
  };
}

/**
 * Stores the next tokens, only if nobody replaced the previous ones first:
 * SoundCloud's refresh tokens work once, so the last pair written must win.
 */
export async function replaceSoundCloudTokens(
  workspaceId: string,
  previousEncrypted: string,
  tokens: SoundCloudTokenPair & { accessExpiresAt: Date },
): Promise<boolean> {
  const rows = await db()
    .update(soundcloudConnection)
    .set({
      tokensEncrypted: sealTokens(tokens),
      accessExpiresAt: tokens.accessExpiresAt,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(soundcloudConnection.workspaceId, workspaceId),
        eq(soundcloudConnection.tokensEncrypted, previousEncrypted),
      ),
    )
    .returning({ workspaceId: soundcloudConnection.workspaceId });
  return rows.length > 0;
}

export interface NewSoundCloudConnection {
  accountUrn: string;
  username: string;
  profileUrl: string;
  tokens: SoundCloudTokenPair & { accessExpiresAt: Date };
}

/**
 * Saves a new connection, replacing any earlier one, and queues its first
 * check for the session that connected. Results of an earlier account go.
 */
export async function saveSoundCloudConnection(
  workspaceId: string,
  actor: { userId: string; sessionId: string },
  connection: NewSoundCloudConnection,
  now: Date = new Date(),
): Promise<void> {
  await db().transaction(async (tx) => {
    await tx.delete(soundcloudCheck).where(eq(soundcloudCheck.workspaceId, workspaceId));
    const values = {
      status: "connected" as const,
      accountUrn: connection.accountUrn,
      username: connection.username,
      profileUrl: connection.profileUrl,
      tokensEncrypted: sealTokens(connection.tokens),
      accessExpiresAt: connection.tokens.accessExpiresAt,
      checkRequestedAt: now,
      updatedAt: now,
    };
    await tx
      .insert(soundcloudConnection)
      .values({ workspaceId, ...values })
      .onConflictDoUpdate({ target: soundcloudConnection.workspaceId, set: values });
    await tx.insert(soundcloudCheck).values({
      workspaceId,
      sessionId: actor.sessionId,
      requestedAt: now,
      expiresAt: new Date(now.getTime() + RESULTS_LIFETIME_MS),
    });
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId: actor.userId,
      action: "soundcloud.connected",
      entity: "soundcloud_connection",
    });
  });
}

/**
 * SoundCloud withdrew the access: the tokens and every result go, and only
 * the status stays, so the page can say what happened.
 */
export async function markSoundCloudRevoked(workspaceId: string): Promise<void> {
  await db().transaction(async (tx) => {
    await tx.delete(soundcloudCheck).where(eq(soundcloudCheck.workspaceId, workspaceId));
    const rows = await tx
      .update(soundcloudConnection)
      .set({
        status: "revoked",
        accountUrn: null,
        username: null,
        profileUrl: null,
        tokensEncrypted: null,
        accessExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(soundcloudConnection.workspaceId, workspaceId),
          eq(soundcloudConnection.status, "connected"),
        ),
      )
      .returning({ workspaceId: soundcloudConnection.workspaceId });
    if (rows.length === 0) return;
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "system",
      action: "soundcloud.revoked",
      entity: "soundcloud_connection",
    });
  });
}

/**
 * "Disconnect": deletes the connection with all its results, and hands back
 * the tokens so SoundCloud can be asked to end the access too.
 */
export async function removeSoundCloudConnection(
  workspaceId: string,
  actorUserId: string,
): Promise<{ tokens: SoundCloudTokenPair | null } | null> {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .delete(soundcloudConnection)
      .where(eq(soundcloudConnection.workspaceId, workspaceId))
      .returning({ tokensEncrypted: soundcloudConnection.tokensEncrypted });
    if (!row) return null;
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: "soundcloud.disconnected",
      entity: "soundcloud_connection",
    });
    let tokens: SoundCloudTokenPair | null = null;
    if (row.tokensEncrypted) {
      try {
        tokens = tokenPairSchema.parse(JSON.parse(decrypt("credentials", row.tokensEncrypted)));
      } catch {
        // Deleted here anyway; the artist can still remove the access on SoundCloud.
        tokens = null;
      }
    }
    return { tokens };
  });
}

export type RequestCheckResult =
  | { ok: true; checkId: string }
  | { ok: false; error: "not_connected" }
  | { ok: false; error: "cooldown"; allowedAt: Date };

/**
 * "Check now": queues a check for this sign-in session, at most one every 15
 * minutes per workspace. Results another session asked for go first: they
 * belong to that session only.
 */
export async function requestSoundCloudCheck(
  workspaceId: string,
  sessionId: string,
  now: Date = new Date(),
): Promise<RequestCheckResult> {
  return db().transaction(async (tx) => {
    const [connection] = await tx
      .select({
        status: soundcloudConnection.status,
        checkRequestedAt: soundcloudConnection.checkRequestedAt,
      })
      .from(soundcloudConnection)
      .where(eq(soundcloudConnection.workspaceId, workspaceId))
      .for("update");
    if (connection?.status !== "connected") return { ok: false, error: "not_connected" };
    const allowedAt = checkAllowedAt(connection.checkRequestedAt, now);
    if (allowedAt !== null) return { ok: false, error: "cooldown", allowedAt };
    await tx
      .update(soundcloudConnection)
      .set({ checkRequestedAt: now })
      .where(eq(soundcloudConnection.workspaceId, workspaceId));
    await tx
      .delete(soundcloudCheck)
      .where(
        and(
          eq(soundcloudCheck.workspaceId, workspaceId),
          sql`${soundcloudCheck.sessionId} <> ${sessionId}`,
        ),
      );
    const expiresAt = new Date(now.getTime() + RESULTS_LIFETIME_MS);
    const [row] = await tx
      .insert(soundcloudCheck)
      .values({ workspaceId, sessionId, requestedAt: now, expiresAt })
      .onConflictDoUpdate({
        target: soundcloudCheck.workspaceId,
        // A check already running finishes; this one waits for its turn.
        set: { state: "queued", problem: null, requestedAt: now, expiresAt },
      })
      .returning({ id: soundcloudCheck.id });
    if (!row) throw new Error("soundcloud check upsert returned no row");
    return { ok: true, checkId: row.id };
  });
}

/** A check that has run this long was cut off, by a restart say. */
const STALE_RUN_MS = 10 * 60 * 1000;
// One check at a time on the whole instance: the API budget is per app.
const CLAIM_LOCK = sql`pg_advisory_xact_lock(hashtext('linktrack.soundcloud-check'))`;

/**
 * Takes the next queued check, or a given one, unless another check is
 * running anywhere: the web process (after "Check now") and the worker both
 * call this, and only one of them gets it.
 */
export async function claimSoundCloudCheck(
  now: Date = new Date(),
  checkId?: string,
): Promise<{ checkId: string; workspaceId: string } | null> {
  return db().transaction(async (tx) => {
    await tx.execute(sql`select ${CLAIM_LOCK}`);
    await tx
      .update(soundcloudCheck)
      .set({ state: "failed", problem: "unreachable", startedAt: null })
      .where(
        and(
          eq(soundcloudCheck.state, "running"),
          lt(soundcloudCheck.startedAt, new Date(now.getTime() - STALE_RUN_MS)),
        ),
      );
    const [running] = await tx
      .select({ id: soundcloudCheck.id })
      .from(soundcloudCheck)
      .where(eq(soundcloudCheck.state, "running"))
      .limit(1);
    if (running) return null;
    const [next] = await tx
      .select({ id: soundcloudCheck.id, workspaceId: soundcloudCheck.workspaceId })
      .from(soundcloudCheck)
      .where(
        and(
          eq(soundcloudCheck.state, "queued"),
          gt(soundcloudCheck.expiresAt, now),
          checkId ? eq(soundcloudCheck.id, checkId) : undefined,
        ),
      )
      .orderBy(asc(soundcloudCheck.requestedAt))
      .limit(1);
    if (!next) return null;
    await tx
      .update(soundcloudCheck)
      .set({ state: "running", startedAt: now })
      .where(eq(soundcloudCheck.id, next.id));
    return { checkId: next.id, workspaceId: next.workspaceId };
  });
}

export interface SoundCloudCheckResults {
  problem: SoundCloudCheckProblem | null;
  followers: number | null;
  tracks: {
    trackId: string;
    state: SoundCloudTrackState;
    likes: number | null;
    reposts: number | null;
    comments: number | null;
    sourceUrl: string | null;
  }[];
  signals: { contactId: string; trackId: string | null; kind: SoundCloudSignalKind }[];
}

/**
 * Replaces the check's results with what was just read. Does nothing when
 * the check was deleted meanwhile (a sign-out, a disconnect).
 */
export async function saveSoundCloudCheckResults(
  workspaceId: string,
  checkId: string,
  results: SoundCloudCheckResults,
  now: Date = new Date(),
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [check] = await tx
      .select({ id: soundcloudCheck.id })
      .from(soundcloudCheck)
      .where(and(eq(soundcloudCheck.workspaceId, workspaceId), eq(soundcloudCheck.id, checkId)))
      .for("update");
    if (!check) return false;
    const ofCheck = (table: typeof soundcloudSignal | typeof soundcloudTrackResult) =>
      and(eq(table.workspaceId, workspaceId), eq(table.checkId, checkId));
    await tx.delete(soundcloudSignal).where(ofCheck(soundcloudSignal));
    await tx.delete(soundcloudTrackResult).where(ofCheck(soundcloudTrackResult));
    // Contacts erased and tracks deleted while the check ran are left out.
    const contactIds = [...new Set(results.signals.map((signal) => signal.contactId))];
    const trackIds = [...new Set(results.tracks.map((row) => row.trackId))];
    const liveContacts = new Set(
      contactIds.length === 0
        ? []
        : (
            await tx
              .select({ id: contact.id })
              .from(contact)
              .where(and(eq(contact.workspaceId, workspaceId), inArray(contact.id, contactIds)))
          ).map((row) => row.id),
    );
    const liveTracks = new Set(
      trackIds.length === 0
        ? []
        : (
            await tx
              .select({ id: track.id })
              .from(track)
              .where(and(eq(track.workspaceId, workspaceId), inArray(track.id, trackIds)))
          ).map((row) => row.id),
    );
    const tracks = results.tracks.filter((row) => liveTracks.has(row.trackId));
    if (tracks.length > 0) {
      await tx
        .insert(soundcloudTrackResult)
        .values(tracks.map((row) => ({ workspaceId, checkId, ...row })));
    }
    const signals = results.signals.filter(
      (signal) =>
        liveContacts.has(signal.contactId) &&
        (signal.trackId === null || liveTracks.has(signal.trackId)),
    );
    if (signals.length > 0) {
      await tx
        .insert(soundcloudSignal)
        .values(signals.map((signal) => ({ workspaceId, checkId, ...signal })))
        .onConflictDoNothing();
    }
    await tx
      .update(soundcloudCheck)
      .set({
        state: "done",
        problem: results.problem,
        checkedAt: now,
        followers: results.followers,
        startedAt: null,
      })
      .where(eq(soundcloudCheck.id, checkId));
    return true;
  });
}

/** A check that read nothing usable; earlier results, if any, stay. */
export async function failSoundCloudCheck(
  workspaceId: string,
  checkId: string,
  problem: SoundCloudCheckProblem,
): Promise<void> {
  await db()
    .update(soundcloudCheck)
    .set({ state: "failed", problem, startedAt: null })
    .where(and(eq(soundcloudCheck.workspaceId, workspaceId), eq(soundcloudCheck.id, checkId)));
}

/** Results past their 12 hours, in every workspace. */
export async function purgeExpiredSoundCloudChecks(now: Date = new Date()): Promise<number> {
  const rows = await db()
    .delete(soundcloudCheck)
    .where(lte(soundcloudCheck.expiresAt, now))
    .returning({ id: soundcloudCheck.id });
  return rows.length;
}

/** The checks waiting, for the worker's sweep. */
export async function hasQueuedSoundCloudCheck(now: Date = new Date()): Promise<boolean> {
  const [row] = await db()
    .select({ id: soundcloudCheck.id })
    .from(soundcloudCheck)
    .where(and(eq(soundcloudCheck.state, "queued"), gt(soundcloudCheck.expiresAt, now)))
    .limit(1);
  return row !== undefined;
}

/** Contacts a SoundCloud profile can be matched to: real, active ones with a profile link. */
export async function soundCloudMatchCandidates(
  workspaceId: string,
): Promise<{ id: string; profileUrl: string }[]> {
  const rows = await db()
    .select({ id: contact.id, profileUrl: contact.soundcloudUrlNormalized })
    .from(contact)
    .where(
      and(
        eq(contact.workspaceId, workspaceId),
        isNotNull(contact.soundcloudUrlNormalized),
        isNull(contact.archivedAt),
        eq(contact.isSample, false),
      ),
    );
  return rows.flatMap(({ id, profileUrl }) => (profileUrl === null ? [] : [{ id, profileUrl }]));
}

export interface SoundCloudProfileCoverage {
  withProfile: number;
  total: number;
}

/**
 * How many of the artist's contacts a check can match: the same real,
 * active contacts as soundCloudMatchCandidates, out of all of them.
 */
export async function soundCloudProfileCoverage(
  workspaceId: string,
): Promise<SoundCloudProfileCoverage> {
  const [row] = await db()
    .select({
      withProfile: sql<number>`count(${contact.soundcloudUrlNormalized})::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(contact)
    .where(
      and(
        eq(contact.workspaceId, workspaceId),
        isNull(contact.archivedAt),
        eq(contact.isSample, false),
      ),
    );
  return { withProfile: row?.withProfile ?? 0, total: row?.total ?? 0 };
}

export interface LinkedSoundCloudTrack {
  trackId: string;
  soundcloudTrackId: string;
  kind: "soundcloud_secret" | "soundcloud_public";
  urlEncrypted: string;
}

/** The artist's active tracks that have a SoundCloud link, one link each (the secret one first). */
export async function linkedSoundCloudTracks(
  workspaceId: string,
  limit: number,
): Promise<LinkedSoundCloudTrack[]> {
  const rows = await db()
    .selectDistinctOn([trackAsset.trackId], {
      trackId: trackAsset.trackId,
      soundcloudTrackId: trackAsset.soundcloudTrackId,
      kind: trackAsset.kind,
      urlEncrypted: trackAsset.urlEncrypted,
    })
    .from(trackAsset)
    .innerJoin(
      track,
      and(eq(track.workspaceId, trackAsset.workspaceId), eq(track.id, trackAsset.trackId)),
    )
    .where(
      and(
        eq(trackAsset.workspaceId, workspaceId),
        inArray(trackAsset.kind, ["soundcloud_secret", "soundcloud_public"]),
        isNotNull(trackAsset.soundcloudTrackId),
        isNull(track.archivedAt),
        eq(track.isSample, false),
      ),
    )
    .orderBy(trackAsset.trackId, sql`${trackAsset.kind} = 'soundcloud_secret' desc`)
    .limit(limit);
  return rows.flatMap((row) =>
    row.soundcloudTrackId !== null && row.kind !== "dropbox"
      ? [{ ...row, soundcloudTrackId: row.soundcloudTrackId, kind: row.kind }]
      : [],
  );
}

export interface SoundCloudCheckView {
  state: SoundCloudCheckState;
  problem: SoundCloudCheckProblem | null;
  checkedAt: Date | null;
  followers: number | null;
  contactsFollowing: number;
  contactsOnTracks: number;
}

/** This session's latest check, while it lasts. */
export async function getSoundCloudCheck(
  workspaceId: string,
  sessionId: string,
  now: Date = new Date(),
): Promise<SoundCloudCheckView | null> {
  const [row] = await db()
    .select({
      id: soundcloudCheck.id,
      state: soundcloudCheck.state,
      problem: soundcloudCheck.problem,
      checkedAt: soundcloudCheck.checkedAt,
      followers: soundcloudCheck.followers,
    })
    .from(soundcloudCheck)
    .where(sessionCheck(workspaceId, sessionId, now));
  if (!row) return null;
  const counts = await db()
    .select({
      kind: sql<
        "follows" | "track"
      >`case when ${soundcloudSignal.kind} = 'follows' then 'follows' else 'track' end`,
      people: sql<number>`count(distinct ${soundcloudSignal.contactId})::int`,
    })
    .from(soundcloudSignal)
    .where(and(eq(soundcloudSignal.workspaceId, workspaceId), eq(soundcloudSignal.checkId, row.id)))
    .groupBy(sql`1`);
  const count = (kind: "follows" | "track") =>
    counts.find((entry) => entry.kind === kind)?.people ?? 0;
  return {
    state: row.state,
    problem: row.problem,
    checkedAt: row.checkedAt,
    followers: row.followers,
    contactsFollowing: count("follows"),
    contactsOnTracks: count("track"),
  };
}

function sessionCheck(workspaceId: string, sessionId: string, now: Date) {
  return and(
    eq(soundcloudCheck.workspaceId, workspaceId),
    eq(soundcloudCheck.sessionId, sessionId),
    gt(soundcloudCheck.expiresAt, now),
  );
}

export interface ContactSoundCloudFacts {
  checkedAt: Date;
  facts: { kind: SoundCloudSignalKind; trackId: string | null; trackTitle: string | null }[];
}

/** What this session's check found about one contact, or null without a finished check. */
export async function contactSoundCloudFacts(
  workspaceId: string,
  sessionId: string,
  contactId: string,
  now: Date = new Date(),
): Promise<ContactSoundCloudFacts | null> {
  const [check] = await db()
    .select({ id: soundcloudCheck.id, checkedAt: soundcloudCheck.checkedAt })
    .from(soundcloudCheck)
    .where(sessionCheck(workspaceId, sessionId, now));
  if (!check?.checkedAt) return null;
  const facts = await db()
    .select({
      kind: soundcloudSignal.kind,
      trackId: soundcloudSignal.trackId,
      trackTitle: track.title,
    })
    .from(soundcloudSignal)
    .leftJoin(
      track,
      and(
        eq(track.workspaceId, soundcloudSignal.workspaceId),
        eq(track.id, soundcloudSignal.trackId),
      ),
    )
    .where(
      and(
        eq(soundcloudSignal.workspaceId, workspaceId),
        eq(soundcloudSignal.checkId, check.id),
        eq(soundcloudSignal.contactId, contactId),
      ),
    )
    .orderBy(soundcloudSignal.kind, track.title);
  return { checkedAt: check.checkedAt, facts };
}

export interface TrackSoundCloudFacts {
  checkedAt: Date;
  state: SoundCloudTrackState;
  likes: number | null;
  reposts: number | null;
  comments: number | null;
  sourceUrl: string | null;
  people: { kind: SoundCloudSignalKind; contactId: string; name: string }[];
}

/** What this session's check found about one track, or null when it was not looked at. */
export async function trackSoundCloudFacts(
  workspaceId: string,
  sessionId: string,
  trackId: string,
  now: Date = new Date(),
): Promise<TrackSoundCloudFacts | null> {
  const [row] = await db()
    .select({
      checkId: soundcloudCheck.id,
      checkedAt: soundcloudCheck.checkedAt,
      state: soundcloudTrackResult.state,
      likes: soundcloudTrackResult.likes,
      reposts: soundcloudTrackResult.reposts,
      comments: soundcloudTrackResult.comments,
      sourceUrl: soundcloudTrackResult.sourceUrl,
    })
    .from(soundcloudCheck)
    .innerJoin(
      soundcloudTrackResult,
      and(
        eq(soundcloudTrackResult.workspaceId, soundcloudCheck.workspaceId),
        eq(soundcloudTrackResult.checkId, soundcloudCheck.id),
        eq(soundcloudTrackResult.trackId, trackId),
      ),
    )
    .where(sessionCheck(workspaceId, sessionId, now));
  if (!row?.checkedAt) return null;
  const people = await db()
    .select({ kind: soundcloudSignal.kind, contactId: contact.id, name: contact.name })
    .from(soundcloudSignal)
    .innerJoin(
      contact,
      and(
        eq(contact.workspaceId, soundcloudSignal.workspaceId),
        eq(contact.id, soundcloudSignal.contactId),
      ),
    )
    .where(
      and(
        eq(soundcloudSignal.workspaceId, workspaceId),
        eq(soundcloudSignal.checkId, row.checkId),
        eq(soundcloudSignal.trackId, trackId),
      ),
    )
    .orderBy(soundcloudSignal.kind, contact.name);
  return {
    checkedAt: row.checkedAt,
    state: row.state,
    likes: row.likes,
    reposts: row.reposts,
    comments: row.comments,
    sourceUrl: row.sourceUrl,
    people,
  };
}
