import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { ListenSessionClaim } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  listenEvent,
  listenLink,
  listenSession,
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
import { heardWeightMs, planHeard } from "@/server/domain/listening/heard";
import type { UaClass } from "@/server/domain/listening/user-agent";
import { discardFollowUpDrafts } from "./follow-ups";
import type { Transaction } from "./listen-links";

export interface BeaconRecord {
  claim: ListenSessionClaim;
  beacon: Pick<Beacon, "visible" | "events" | "listenedMs" | "heard">;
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
    .innerJoin(
      track,
      and(eq(track.workspaceId, campaign.workspaceId), eq(track.id, campaign.trackId)),
    )
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)))
    .for("update", { of: listenLink });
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
 * Applies one beacon: creates the session on its first valid page view, inserts
 * new milestones, raises listened time, and updates the link's aggregates, all
 * in one transaction. The rules themselves live in `planBeacon`.
 */
export async function recordBeacon(
  workspaceId: string,
  listenLinkId: string,
  record: BeaconRecord,
): Promise<BeaconOutcome> {
  return db().transaction(async (tx) => {
    const link = await lockLink(tx, workspaceId, listenLinkId);
    if (!link) return IGNORED;
    const { claim, now } = record;
    const session = await findSession(tx, workspaceId, listenLinkId, claim.sessionId);
    const recorded = new Set<ListenMilestone>(
      session
        ? (
            await tx
              .select({ type: listenEvent.type })
              .from(listenEvent)
              .where(
                and(
                  eq(listenEvent.workspaceId, workspaceId),
                  eq(listenEvent.listenSessionId, session.id),
                  inArray(listenEvent.type, [...LISTEN_MILESTONES]),
                ),
              )
          ).map((row) => row.type as ListenMilestone)
        : [],
    );

    const trackDurationMs = link.durationSeconds === null ? null : link.durationSeconds * 1000;
    const plan = planBeacon(record.beacon, {
      sessionExists: session !== undefined,
      recorded,
      sessionListenedMs: session?.listenedMs ?? 0,
      issuedAt: claim.issuedAt,
      now,
      trackDurationMs,
    });
    if (!plan.accepted) return IGNORED;
    const heard = planHeard(record.beacon.heard, {
      played: recorded.has("play_start") || plan.newEvents.includes("play_start"),
      reportedListenedMs: record.beacon.listenedMs,
      wallClockMs: listeningWallClockMs(claim.issuedAt, now),
      trackDurationMs,
      storedWeightMs: heardWeightMs(session?.heard ?? []),
    });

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
      .set({ listenedMs: plan.listenedMs, lastSeenAt: now, ...(heard ? { heard } : {}) })
      .where(
        and(eq(listenSession.workspaceId, workspaceId), eq(listenSession.id, claim.sessionId)),
      );

    if (added.size > 0 || plan.listenedDeltaMs > 0) {
      const depth = depthPercent([...recorded, ...added]);
      await tx
        .update(listenLink)
        .set({
          sessions: plan.createSession ? sql`${listenLink.sessions} + 1` : undefined,
          plays: added.has("play_start") ? sql`${listenLink.plays} + 1` : undefined,
          maxDepthPercent: sql`greatest(${listenLink.maxDepthPercent}, ${depth})`,
          listenedMs: sql`${listenLink.listenedMs} + ${plan.listenedDeltaMs}`,
          firstViewedAt: opened ? sql`coalesce(${listenLink.firstViewedAt}, ${now})` : undefined,
          soundcloudOpenedAt: added.has("soundcloud_open")
            ? sql`coalesce(${listenLink.soundcloudOpenedAt}, ${now})`
            : undefined,
          completedAt: added.has("complete")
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
 */
export async function recordDownload(
  workspaceId: string,
  listenLinkId: string,
  sessionId: string,
  now: Date,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    if (!(await lockLink(tx, workspaceId, listenLinkId))) return false;
    if (!(await findSession(tx, workspaceId, listenLinkId, sessionId))) return false;
    await tx
      .insert(listenEvent)
      .values({ workspaceId, listenSessionId: sessionId, type: "download", createdAt: now });
    await tx
      .update(listenSession)
      .set({ lastSeenAt: now })
      .where(and(eq(listenSession.workspaceId, workspaceId), eq(listenSession.id, sessionId)));
    await tx
      .update(listenLink)
      .set({ downloads: sql`${listenLink.downloads} + 1`, lastActivityAt: now })
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, listenLinkId)));
    return true;
  });
}

/**
 * Whether this listening visit already started its play. Such a visit keeps
 * streaming when its own play reached the link's play limit.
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
