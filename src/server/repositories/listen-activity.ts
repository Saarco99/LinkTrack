import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { ListenSessionClaim } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  listenEvent,
  listenLink,
  listenLinkTrack,
  listenSession,
  listenSessionTrack,
  releaseTrack,
  track,
} from "@/server/db/schema";
import {
  depthPercent,
  isOpenEvent,
  LISTEN_MILESTONES,
  listeningWallClockMs,
  planBeacon,
  type Beacon,
  type ListenMilestone,
} from "@/server/domain/listening/beacon";
import { heardPercent, heardWeightMs, planHeard } from "@/server/domain/listening/heard";
import { releaseDepthPercent } from "@/server/domain/listening/release";
import type { UaClass } from "@/server/domain/listening/user-agent";
import { trackOfCampaign } from "./campaign-subject";
import { discardFollowUpDrafts } from "./follow-ups";
import type { Transaction } from "./listen-links";

export interface BeaconRecord {
  claim: ListenSessionClaim;
  beacon: Pick<Beacon, "visible" | "events" | "listenedMs" | "heard" | "heardLengthMs" | "track">;
  uaClass: UaClass;
  ipHash: string | null;
  now: Date;
}

export interface BeaconOutcome {
  accepted: boolean;
  createdSession: boolean;
  /** Milestones actually inserted; repeats are left out by the unique index. */
  recordedEvents: ListenMilestone[];
}

const IGNORED: BeaconOutcome = { accepted: false, createdSession: false, recordedEvents: [] };

/**
 * Locks the link row for the transaction, so concurrent beacons of one link
 * (a periodic one and the one sent on pagehide) apply one after the other and
 * the aggregates never race.
 */
async function lockLink(tx: Transaction, workspaceId: string, listenLinkId: string) {
  const [row] = await tx
    .select({
      id: listenLink.id,
      campaignRecipientId: listenLink.campaignRecipientId,
      releaseId: campaign.releaseId,
      durationSeconds: track.durationSeconds,
    })
    .from(listenLink)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .leftJoin(track, trackOfCampaign)
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
    // Beacons take turns, and wait for a new token. Not a full "update" lock:
    // an erasure keeps rows that refer to the link while it holds the messages
    // a first open deletes, and must not wait for this one.
    .for("no key update", { of: listenLink });
  return row;
}

type LockedLink = NonNullable<Awaited<ReturnType<typeof lockLink>>>;

const millis = (seconds: number | null) => (seconds === null ? null : seconds * 1000);

/** What a beacon is about: the single track, a track of the release, or only its page. */
interface BeaconScope {
  /** Null on a single track, and when a release's beacon names no track of it. */
  releaseTrackId: string | null;
  trackDurationMs: number | null;
  events: ListenMilestone[];
}

/**
 * Null when the beacon does not fit the link. A track that is not (or no
 * longer) on the release records nothing but the visit itself, and nothing
 * on a release leads to SoundCloud.
 */
async function beaconScope(
  tx: Transaction,
  workspaceId: string,
  link: LockedLink,
  beacon: BeaconRecord["beacon"],
): Promise<BeaconScope | null> {
  if (link.releaseId === null) {
    if (beacon.track !== undefined) return null;
    return {
      releaseTrackId: null,
      trackDurationMs: millis(link.durationSeconds),
      events: beacon.events,
    };
  }
  const [found] =
    beacon.track === undefined
      ? []
      : await tx
          .select({ trackId: track.id, durationSeconds: track.durationSeconds })
          .from(releaseTrack)
          .innerJoin(
            track,
            and(
              eq(track.workspaceId, releaseTrack.workspaceId),
              eq(track.id, releaseTrack.trackId),
            ),
          )
          .where(
            and(
              eq(releaseTrack.workspaceId, workspaceId),
              eq(releaseTrack.releaseId, link.releaseId),
              eq(releaseTrack.trackId, beacon.track),
            ),
          );
  return {
    releaseTrackId: found?.trackId ?? null,
    trackDurationMs: millis(found?.durationSeconds ?? null),
    events: beacon.events.filter(
      (event) => event === "page_view" || (found !== undefined && event !== "soundcloud_open"),
    ),
  };
}

/** What the visit already did on one track of a release. */
async function findSessionTrack(
  tx: Transaction,
  workspaceId: string,
  sessionId: string,
  trackId: string,
) {
  const [row] = await tx
    .select({ listenedMs: listenSessionTrack.listenedMs, heard: listenSessionTrack.heard })
    .from(listenSessionTrack)
    .where(
      and(
        eq(listenSessionTrack.workspaceId, workspaceId),
        eq(listenSessionTrack.listenSessionId, sessionId),
        eq(listenSessionTrack.trackId, trackId),
      ),
    );
  return row;
}

async function findSession(
  tx: Transaction,
  workspaceId: string,
  listenLinkId: string,
  sessionId: string,
) {
  const [row] = await tx
    .select({
      id: listenSession.id,
      listenedMs: listenSession.listenedMs,
      heard: listenSession.heard,
    })
    .from(listenSession)
    .where(
      and(
        eq(listenSession.workspaceId, workspaceId),
        eq(listenSession.id, sessionId),
        eq(listenSession.listenLinkId, listenLinkId),
      ),
    );
  return row;
}

/**
 * Adds to one person's numbers for one track of a release, and returns the
 * release's totals over the tracks it has now.
 */
async function addToLinkTrack(
  tx: Transaction,
  target: { workspaceId: string; listenLinkId: string; releaseId: string; trackId: string },
  change: { played: boolean; depth: number; listenedMs: number; completed: boolean; now: Date },
): Promise<{ depthPercent: number; completed: boolean }> {
  const { workspaceId, listenLinkId, releaseId, trackId } = target;
  const completedAt = change.completed ? change.now : null;
  await tx
    .insert(listenLinkTrack)
    .values({
      workspaceId,
      listenLinkId,
      trackId,
      plays: change.played ? 1 : 0,
      maxDepthPercent: change.depth,
      listenedMs: change.listenedMs,
      completedAt,
    })
    .onConflictDoUpdate({
      target: [listenLinkTrack.listenLinkId, listenLinkTrack.trackId],
      set: {
        plays: sql`${listenLinkTrack.plays} + excluded.plays`,
        maxDepthPercent: sql`greatest(${listenLinkTrack.maxDepthPercent}, excluded.max_depth_percent)`,
        listenedMs: sql`${listenLinkTrack.listenedMs} + excluded.listened_ms`,
        completedAt: sql`coalesce(${listenLinkTrack.completedAt}, excluded.completed_at)`,
      },
    });
  const tracks = await tx
    .select({
      depth: sql<number>`coalesce(${listenLinkTrack.maxDepthPercent}, 0)`,
      completedAt: listenLinkTrack.completedAt,
    })
    .from(releaseTrack)
    .leftJoin(
      listenLinkTrack,
      and(
        eq(listenLinkTrack.workspaceId, releaseTrack.workspaceId),
        eq(listenLinkTrack.trackId, releaseTrack.trackId),
        eq(listenLinkTrack.listenLinkId, listenLinkId),
      ),
    )
    .where(and(eq(releaseTrack.workspaceId, workspaceId), eq(releaseTrack.releaseId, releaseId)));
  return {
    depthPercent: releaseDepthPercent(
      tracks.map((row) => row.depth),
      tracks.length,
    ),
    completed: tracks.every((row) => row.completedAt !== null),
  };
}

/**
 * Applies one beacon: creates the session on its first valid page view, inserts
 * new milestones, raises listened time, and updates the link's aggregates, all
 * in one transaction. The rules themselves live in `planBeacon`.
 *
 * On a release the same rules run per track; the session and the link then
 * hold the totals (see `listen_link` in the schema).
 */
export async function recordBeacon(
  workspaceId: string,
  listenLinkId: string,
  record: BeaconRecord,
): Promise<BeaconOutcome> {
  return db().transaction(async (tx) => {
    const link = await lockLink(tx, workspaceId, listenLinkId);
    if (!link) return IGNORED;
    const scope = await beaconScope(tx, workspaceId, link, record.beacon);
    if (!scope) return IGNORED;
    const { claim, now } = record;
    const { releaseTrackId, trackDurationMs } = scope;
    const session = await findSession(tx, workspaceId, listenLinkId, claim.sessionId);
    const stored = session
      ? await tx
          .select({ type: listenEvent.type, trackId: listenEvent.trackId })
          .from(listenEvent)
          .where(
            and(
              eq(listenEvent.workspaceId, workspaceId),
              eq(listenEvent.listenSessionId, session.id),
              inArray(listenEvent.type, [...LISTEN_MILESTONES]),
            ),
          )
      : [];
    // The page's own events and those of this track.
    const recorded = new Set(
      stored
        .filter((row) => row.trackId === null || row.trackId === releaseTrackId)
        .map((row) => row.type as ListenMilestone),
    );
    // The session's time is the sum over a release's tracks.
    const before =
      link.releaseId === null
        ? session
        : session && releaseTrackId !== null
          ? await findSessionTrack(tx, workspaceId, session.id, releaseTrackId)
          : undefined;
    const beforeMs = before?.listenedMs ?? 0;
    const otherListenedMs = (session?.listenedMs ?? 0) - beforeMs;

    const plan = planBeacon(
      { ...record.beacon, events: scope.events },
      {
        sessionExists: session !== undefined,
        recorded,
        sessionListenedMs: beforeMs,
        otherListenedMs,
        issuedAt: claim.issuedAt,
        now,
        trackDurationMs,
      },
    );
    if (!plan.accepted) return IGNORED;
    const heard = planHeard(record.beacon.heard, {
      played: recorded.has("play_start") || plan.newEvents.includes("play_start"),
      reportedListenedMs: record.beacon.listenedMs,
      wallClockMs: listeningWallClockMs(claim.issuedAt, now) - otherListenedMs,
      trackDurationMs,
      storedWeightMs: heardWeightMs(before?.heard ?? []),
    });
    const heardValues = heard
      ? { heard, heardLengthMs: record.beacon.heardLengthMs ?? null }
      : undefined;

    if (plan.createSession) {
      await tx.insert(listenSession).values({
        id: claim.sessionId,
        workspaceId,
        listenLinkId,
        startedAt: now,
        uaClass: record.uaClass,
        ipHash: record.ipHash,
        lastSeenAt: now,
      });
    }
    const inserted =
      plan.newEvents.length === 0
        ? []
        : await tx
            .insert(listenEvent)
            .values(
              plan.newEvents.map((type) => ({
                workspaceId,
                listenSessionId: claim.sessionId,
                type,
                trackId: type === "page_view" ? null : releaseTrackId,
                createdAt: now,
              })),
            )
            .onConflictDoNothing()
            .returning({ type: listenEvent.type });
    const recordedEvents = inserted.map((row) => row.type as ListenMilestone);
    const added = new Set(recordedEvents);
    const opened = recordedEvents.some(isOpenEvent);

    await tx
      .update(listenSession)
      .set({
        listenedMs: otherListenedMs + plan.listenedMs,
        lastSeenAt: now,
        ...(link.releaseId === null ? heardValues : undefined),
      })
      .where(
        and(eq(listenSession.workspaceId, workspaceId), eq(listenSession.id, claim.sessionId)),
      );
    if (releaseTrackId !== null && (plan.listenedDeltaMs > 0 || heard)) {
      const values = { listenedMs: plan.listenedMs, ...heardValues };
      await tx
        .insert(listenSessionTrack)
        .values({
          workspaceId,
          listenSessionId: claim.sessionId,
          trackId: releaseTrackId,
          ...values,
        })
        .onConflictDoUpdate({
          target: [listenSessionTrack.listenSessionId, listenSessionTrack.trackId],
          set: values,
        });
    }

    // New parts can still be heard once the listened time has reached its limit.
    if (added.size > 0 || plan.listenedDeltaMs > 0 || heard) {
      const trackDepth = Math.max(
        depthPercent([...recorded, ...added]),
        heardPercent(heard, record.beacon.heardLengthMs ?? trackDurationMs),
      );
      const totals =
        link.releaseId !== null && releaseTrackId !== null
          ? await addToLinkTrack(
              tx,
              { workspaceId, listenLinkId, releaseId: link.releaseId, trackId: releaseTrackId },
              {
                played: added.has("play_start"),
                depth: trackDepth,
                listenedMs: plan.listenedDeltaMs,
                completed: added.has("complete"),
                now,
              },
            )
          : { depthPercent: trackDepth, completed: added.has("complete") };
      // A visit counts as one play, also when it plays several tracks.
      const firstPlay = added.has("play_start") && !stored.some((row) => row.type === "play_start");
      await tx
        .update(listenLink)
        .set({
          sessions: plan.createSession ? sql`${listenLink.sessions} + 1` : undefined,
          plays: firstPlay ? sql`${listenLink.plays} + 1` : undefined,
          maxDepthPercent: sql`greatest(${listenLink.maxDepthPercent}, ${totals.depthPercent})`,
          listenedMs: sql`${listenLink.listenedMs} + ${plan.listenedDeltaMs}`,
          firstViewedAt: opened ? sql`coalesce(${listenLink.firstViewedAt}, ${now})` : undefined,
          soundcloudOpenedAt: added.has("soundcloud_open")
            ? sql`coalesce(${listenLink.soundcloudOpenedAt}, ${now})`
            : undefined,
          completedAt: totals.completed
            ? sql`coalesce(${listenLink.completedAt}, ${now})`
            : undefined,
          lastActivityAt: now,
        })
        .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
    }
    // They opened it: a follow-up drafted for them is no longer wanted.
    if (opened) {
      await discardFollowUpDrafts(tx, workspaceId, link.campaignRecipientId);
    }
    return { accepted: true, createdSession: plan.createSession, recordedEvents };
  });
}

/**
 * Counts a download in an existing session. A session that no beacon created
 * (a scanner following the link) counts nothing. Returns whether it counted.
 * On a release, `releaseTrackId` says which of its tracks it was.
 */
export async function recordDownload(
  workspaceId: string,
  listenLinkId: string,
  sessionId: string,
  now: Date,
  releaseTrackId: string | null = null,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    if (!(await lockLink(tx, workspaceId, listenLinkId))) return false;
    if (!(await findSession(tx, workspaceId, listenLinkId, sessionId))) return false;
    await tx.insert(listenEvent).values({
      workspaceId,
      listenSessionId: sessionId,
      type: "download",
      trackId: releaseTrackId,
      createdAt: now,
    });
    await tx
      .update(listenSession)
      .set({ lastSeenAt: now })
      .where(and(eq(listenSession.workspaceId, workspaceId), eq(listenSession.id, sessionId)));
    if (releaseTrackId !== null) {
      await tx
        .insert(listenLinkTrack)
        .values({ workspaceId, listenLinkId, trackId: releaseTrackId, downloads: 1 })
        .onConflictDoUpdate({
          target: [listenLinkTrack.listenLinkId, listenLinkTrack.trackId],
          set: { downloads: sql`${listenLinkTrack.downloads} + 1` },
        });
    }
    await tx
      .update(listenLink)
      .set({ downloads: sql`${listenLink.downloads} + 1`, lastActivityAt: now })
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
    return true;
  });
}

/**
 * Whether this listening visit already counts as a play (more than 5 seconds
 * heard, play.ts), on any track. Such a visit keeps streaming when its own
 * play reached the link's play limit.
 */
export async function sessionHasPlayed(
  workspaceId: string,
  listenLinkId: string,
  sessionId: string,
): Promise<boolean> {
  const [row] = await db()
    .select({ id: listenEvent.id })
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
        eq(listenEvent.listenSessionId, sessionId),
        eq(listenEvent.type, "play_start"),
        eq(listenSession.listenLinkId, listenLinkId),
      ),
    )
    .limit(1);
  return row !== undefined;
}
