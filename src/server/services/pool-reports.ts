import "server-only";
import { and, count, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistProfile,
  poolBlock,
  poolEntry,
  poolReport,
  track,
  trackAudio,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import { AUDIO_CONTENT_TYPES } from "@/server/domain/audio";
import { agreedToAiRule } from "@/server/domain/pool";
import { REPORTS_A_DAY, type ReportInput, type ReportReason } from "@/server/domain/pool-reports";
import { recordAdminAudit } from "@/server/repositories/admin-audit";
import { hasPlayableFile } from "@/server/repositories/playable-file";
import { listAlertAdmins } from "@/server/repositories/server-alerts";
import { counted, unavailableResponse } from "./listening-media";
import { canBeHeard, stayGoesOn } from "./pool";
import type { Person } from "./pool-emails";
import { audioResponse } from "./track-audio";

/*
 * Reports about tracks in the pool, and what an admin does about them
 * (ADR-0007 section 8). A decision is about the track, not about one stay: a
 * report may be read after the stay it was about, when the track is in again.
 */

/** Reports about messages have a service of their own (pool-message-reports.ts). */
const aboutTrack = eq(poolReport.aboutMessage, false);

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

export type ReportResult<Found = object> =
  | ({ ok: true; reporter: Person; admins: Person[] } & Found)
  | { ok: false; code: "gone" | "already" | "too_many" };

/** Whether an account sent its reports for today. The caller holds the account's row. */
export async function reportedTooMuch(tx: Transaction, userId: string): Promise<boolean> {
  const [today] = await tx
    .select({ value: count() })
    .from(poolReport)
    .where(
      and(
        eq(poolReport.reporterUserId, userId),
        gt(poolReport.createdAt, sql`now() - interval '1 day'`),
      ),
    );
  return (today?.value ?? 0) >= REPORTS_A_DAY;
}

export async function adminsToTell(): Promise<Person[]> {
  const admins = (await listAlertAdmins()).filter((admin) => admin.confirmed);
  return admins.map(({ name, email }) => ({ name, address: email }));
}

/** One listener reports one track they can hear now. */
export async function reportTrack(
  input: { userId: string; entryId: string } & ReportInput,
): Promise<ReportResult<{ track: string }>> {
  const { userId, entryId } = input;
  const result = await db().transaction(async (tx) => {
    // One account's reports wait for each other, so the day's number holds.
    const [reporter] = await tx
      .select({ address: user.email, name: user.name })
      .from(user)
      .where(eq(user.id, userId))
      .for("no key update");
    // Waits for an admin who is taking the track out right now: a report saved
    // after that decision would never be answered.
    const [entry] = await tx
      .select({ workspaceId: poolEntry.workspaceId, title: track.title })
      .from(poolEntry)
      .innerJoin(
        track,
        and(eq(track.workspaceId, poolEntry.workspaceId), eq(track.id, poolEntry.trackId)),
      )
      .innerJoin(
        trackAudio,
        and(eq(trackAudio.workspaceId, track.workspaceId), eq(trackAudio.trackId, track.id)),
      )
      .where(and(eq(poolEntry.id, entryId), canBeHeard))
      .for("share", { of: poolEntry });
    if (!reporter || !entry) return { ok: false, code: "gone" } as const;
    if (await reportedTooMuch(tx, userId)) return { ok: false, code: "too_many" } as const;
    const added = await tx
      .insert(poolReport)
      .values({
        workspaceId: entry.workspaceId,
        entryId,
        reporterUserId: userId,
        reason: input.reason,
        words: input.words ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: poolReport.id });
    if (added.length === 0) return { ok: false, code: "already" } as const;
    return { ok: true, track: entry.title, reporter } as const;
  });
  return result.ok ? { ...result, admins: await adminsToTell() } : result;
}

/** Which of these tracks the listener reported and still waits for. */
export async function openReportsOf(
  userId: string,
  entryIds: readonly string[],
): Promise<Set<string>> {
  if (entryIds.length === 0) return new Set();
  const rows = await db()
    .select({ entryId: poolReport.entryId })
    .from(poolReport)
    .where(
      and(
        eq(poolReport.reporterUserId, userId),
        aboutTrack,
        inArray(poolReport.entryId, [...entryIds]),
        isNull(poolReport.decidedAt),
      ),
    );
  return new Set(rows.flatMap((row) => row.entryId ?? []));
}

// Admin side: a view across every workspace, behind requireAdmin().

export interface ReportedTrack {
  trackId: string;
  title: string;
  artist: string;
  owner: { userId: string; email: string } | null;
  /** "in": listeners can hear it now. */
  state: "in" | "removed" | "gone";
  removedReason: string | null;
  /** False for a track that went in before the rule: it may stay until its time is over. */
  agreedToAiRule: boolean;
  hasAudio: boolean;
  openReports: number;
  reports: {
    id: string;
    reason: ReportReason;
    words: string | null;
    reporterEmail: string | null;
    decision: "taken_out" | "kept" | null;
    createdAt: Date;
  }[];
}

export const REPORTS_PAGE_SIZE = 20;

/** Tracks with a report: those that wait for a decision, or the decided ones. */
export async function listReportedTracks(input: {
  waiting: boolean;
  page: number;
}): Promise<{ tracks: ReportedTrack[]; hasMore: boolean }> {
  const openReports = sql<number>`count(*) filter (where ${poolReport.decidedAt} is null)`.mapWith(
    Number,
  );
  const found = await db()
    .select({ trackId: poolEntry.trackId, openReports })
    .from(poolReport)
    .innerJoin(
      poolEntry,
      and(eq(poolEntry.workspaceId, poolReport.workspaceId), eq(poolEntry.id, poolReport.entryId)),
    )
    .where(aboutTrack)
    .groupBy(poolEntry.trackId)
    .having(input.waiting ? sql`${openReports} > 0` : sql`${openReports} = 0`)
    // The one that waits longest is read first; decided ones, the latest first.
    .orderBy(
      input.waiting
        ? sql`min(${poolReport.createdAt}) filter (where ${poolReport.decidedAt} is null)`
        : sql`max(${poolReport.decidedAt}) desc`,
      poolEntry.trackId,
    )
    .limit(REPORTS_PAGE_SIZE + 1)
    .offset((input.page - 1) * REPORTS_PAGE_SIZE);
  const shown = found.slice(0, REPORTS_PAGE_SIZE);
  if (shown.length === 0) return { tracks: [], hasMore: false };
  const trackIds = shown.map((row) => row.trackId);
  const [details, reports] = await Promise.all([
    db()
      .selectDistinctOn([poolEntry.trackId], {
        trackId: poolEntry.trackId,
        title: track.title,
        artist: sql<string>`coalesce(${track.artistDisplay}, ${artistProfile.displayName}, ${workspace.name})`,
        ownerId: user.id,
        ownerEmail: user.email,
        isIn: sql<boolean>`coalesce(${canBeHeard}, false)`,
        removedReason: poolEntry.removedReason,
        statementVersion: poolEntry.statementVersion,
        hasAudio: sql<boolean>`coalesce(${hasPlayableFile}, false)`,
      })
      .from(poolEntry)
      .innerJoin(
        track,
        and(eq(track.workspaceId, poolEntry.workspaceId), eq(track.id, poolEntry.trackId)),
      )
      .innerJoin(workspace, eq(workspace.id, poolEntry.workspaceId))
      .leftJoin(artistProfile, eq(artistProfile.workspaceId, poolEntry.workspaceId))
      .leftJoin(
        trackAudio,
        and(eq(trackAudio.workspaceId, track.workspaceId), eq(trackAudio.trackId, track.id)),
      )
      .leftJoin(
        workspaceMember,
        and(
          eq(workspaceMember.workspaceId, poolEntry.workspaceId),
          eq(workspaceMember.role, "owner"),
        ),
      )
      .leftJoin(user, eq(user.id, workspaceMember.userId))
      .where(inArray(poolEntry.trackId, trackIds))
      .orderBy(poolEntry.trackId, desc(poolEntry.startsAt)),
    db()
      .select({
        trackId: poolEntry.trackId,
        id: poolReport.id,
        reason: poolReport.reason,
        words: poolReport.words,
        reporterEmail: user.email,
        decision: poolReport.decision,
        createdAt: poolReport.createdAt,
      })
      .from(poolReport)
      .innerJoin(
        poolEntry,
        and(
          eq(poolEntry.workspaceId, poolReport.workspaceId),
          eq(poolEntry.id, poolReport.entryId),
        ),
      )
      .leftJoin(user, eq(user.id, poolReport.reporterUserId))
      .where(and(inArray(poolEntry.trackId, trackIds), aboutTrack))
      .orderBy(desc(poolReport.createdAt)),
  ]);
  return {
    hasMore: found.length > REPORTS_PAGE_SIZE,
    tracks: shown.flatMap(({ trackId, openReports: waiting }) => {
      const row = details.find((one) => one.trackId === trackId);
      if (!row) return [];
      return {
        trackId,
        title: row.title,
        artist: row.artist,
        owner:
          row.ownerId && row.ownerEmail ? { userId: row.ownerId, email: row.ownerEmail } : null,
        state: row.removedReason !== null ? "removed" : row.isIn ? "in" : "gone",
        removedReason: row.removedReason,
        agreedToAiRule: agreedToAiRule(row.statementVersion),
        hasAudio: row.hasAudio,
        openReports: waiting,
        reports: reports.filter((one) => one.trackId === trackId),
      } as const;
    }),
  };
}

/** Somebody whose report was answered, and the title they reported. The artist may have renamed it since. */
export interface Reporter extends Person {
  track: string;
}

export interface Decision {
  /** False when it was so already, for example after another admin's press: nobody is told twice. */
  changed: boolean;
  track: string;
  owners: Person[];
  /** Everybody whose report this answers. */
  reporters: Reporter[];
}

/**
 * The newest stay of a track, with its workspace locked like in `putInPool`:
 * two admins, or an admin and the artist, take turns.
 */
async function lockLatestStay(tx: Transaction, trackId: string) {
  const [found] = await tx
    .select({ workspaceId: track.workspaceId, title: track.title })
    .from(track)
    .where(eq(track.id, trackId));
  if (!found) return null;
  await tx
    .select({ id: workspace.id })
    .from(workspace)
    .where(eq(workspace.id, found.workspaceId))
    .for("no key update");
  const [stay] = await tx
    .select({
      id: poolEntry.id,
      removedAt: poolEntry.removedAt,
      goesOn: sql<boolean>`${stayGoesOn}`,
    })
    .from(poolEntry)
    .where(and(eq(poolEntry.workspaceId, found.workspaceId), eq(poolEntry.trackId, trackId)))
    .orderBy(desc(poolEntry.startsAt), desc(poolEntry.createdAt))
    .limit(1);
  return stay ? { ...found, ...stay } : null;
}

async function closeReports(
  tx: Transaction,
  stay: { workspaceId: string },
  trackId: string,
  decision: "taken_out" | "kept",
): Promise<{ closed: number; reporters: Reporter[] }> {
  const closed = await tx
    .update(poolReport)
    .set({ decision, decidedAt: sql`now()` })
    .where(
      and(
        eq(poolReport.workspaceId, stay.workspaceId),
        aboutTrack,
        isNull(poolReport.decidedAt),
        inArray(
          poolReport.entryId,
          tx.select({ id: poolEntry.id }).from(poolEntry).where(eq(poolEntry.trackId, trackId)),
        ),
      ),
    )
    .returning({ id: poolReport.id });
  if (closed.length === 0) return { closed: 0, reporters: [] };
  const reporters = await tx
    .selectDistinctOn([user.id], { address: user.email, name: user.name, track: poolEntry.title })
    .from(poolReport)
    .innerJoin(poolEntry, eq(poolEntry.id, poolReport.entryId))
    .innerJoin(user, eq(user.id, poolReport.reporterUserId))
    .where(
      inArray(
        poolReport.id,
        closed.map((row) => row.id),
      ),
    )
    .orderBy(user.id, desc(poolReport.createdAt));
  return { closed: closed.length, reporters };
}

const ownersOf = (tx: Transaction, workspaceId: string): Promise<Person[]> =>
  tx
    .select({ address: user.email, name: user.name })
    .from(workspaceMember)
    .innerJoin(user, eq(user.id, workspaceMember.userId))
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.role, "owner")));

/** Out of the pool from the next request on, until an admin puts it back. Answers every open report. */
export async function removeFromPool(input: {
  trackId: string;
  adminUserId: string;
  reason: string;
}): Promise<Decision | null> {
  const { trackId, adminUserId, reason } = input;
  return db().transaction(async (tx) => {
    const stay = await lockLatestStay(tx, trackId);
    if (!stay) return null;
    const changed = stay.removedAt === null;
    if (changed) {
      await tx
        .update(poolEntry)
        .set({ removedAt: sql`now()`, removedReason: reason })
        .where(eq(poolEntry.id, stay.id));
      await recordAdminAudit(
        {
          actorUserId: adminUserId,
          action: "pool_track_taken_out",
          targetType: "track",
          targetId: trackId,
          note: reason,
        },
        tx,
      );
    }
    const { reporters } = await closeReports(tx, stay, trackId, "taken_out");
    const owners = changed ? await ownersOf(tx, stay.workspaceId) : [];
    return { changed, track: stay.title, owners, reporters };
  });
}

/** Nothing is wrong with the track: the reports are answered and it stays. */
export async function keepInPool(input: {
  trackId: string;
  adminUserId: string;
}): Promise<Decision | null> {
  const { trackId, adminUserId } = input;
  return db().transaction(async (tx) => {
    const stay = await lockLatestStay(tx, trackId);
    // Another admin took it out in the meantime, which answered the reports.
    if (!stay || stay.removedAt !== null) return null;
    const { closed, reporters } = await closeReports(tx, stay, trackId, "kept");
    if (closed > 0) {
      await recordAdminAudit(
        {
          actorUserId: adminUserId,
          action: "pool_reports_closed",
          targetType: "track",
          targetId: trackId,
          details: { reports: closed },
        },
        tx,
      );
    }
    return { changed: closed > 0, track: stay.title, owners: [], reporters };
  });
}

/**
 * Undoes a removal. The stay goes on until the end it had, unless that has
 * passed or the artist took the track out in the meantime; then it may go in
 * again once it has rested, or at once as a second chance. Its time is not
 * made longer.
 */
export async function putBackInPool(input: {
  trackId: string;
  adminUserId: string;
}): Promise<(Decision & { isIn: boolean }) | null> {
  const { trackId, adminUserId } = input;
  return db().transaction(async (tx) => {
    const stay = await lockLatestStay(tx, trackId);
    if (!stay) return null;
    const changed = stay.removedAt !== null;
    if (changed) {
      await tx
        .update(poolEntry)
        .set({ removedAt: null, removedReason: null })
        .where(eq(poolEntry.id, stay.id));
      await recordAdminAudit(
        {
          actorUserId: adminUserId,
          action: "pool_track_put_back",
          targetType: "track",
          targetId: trackId,
        },
        tx,
      );
    }
    const owners = changed ? await ownersOf(tx, stay.workspaceId) : [];
    return { changed, track: stay.title, owners, reporters: [], isIn: stay.goesOn };
  });
}

export async function getPoolBlock(
  userId: string,
): Promise<{ reason: string; createdAt: Date } | null> {
  const [row] = await db()
    .select({ reason: poolBlock.reason, createdAt: poolBlock.createdAt })
    .from(poolBlock)
    .where(eq(poolBlock.userId, userId));
  return row ?? null;
}

/** Shuts an account out of the pool, as an artist and as a listener. Null when it was already, or is gone. */
export async function blockFromPool(input: {
  userId: string;
  adminUserId: string;
  reason: string;
}): Promise<Person | null> {
  const { userId, adminUserId, reason } = input;
  return db().transaction(async (tx) => {
    const [person] = await tx
      .select({ address: user.email, name: user.name })
      .from(user)
      .where(eq(user.id, userId))
      .for("no key update");
    if (!person) return null;
    const added = await tx
      .insert(poolBlock)
      .values({ userId, reason })
      .onConflictDoNothing()
      .returning({ userId: poolBlock.userId });
    if (added.length === 0) return null;
    await recordAdminAudit(
      {
        actorUserId: adminUserId,
        action: "pool_blocked",
        targetType: "user",
        targetId: userId,
        note: reason,
      },
      tx,
    );
    return person;
  });
}

export async function unblockFromPool(input: {
  userId: string;
  adminUserId: string;
}): Promise<void> {
  const { userId, adminUserId } = input;
  await db().transaction(async (tx) => {
    const removed = await tx
      .delete(poolBlock)
      .where(eq(poolBlock.userId, userId))
      .returning({ userId: poolBlock.userId });
    if (removed.length === 0) return;
    await recordAdminAudit(
      {
        actorUserId: adminUserId,
        action: "pool_unblocked",
        targetType: "user",
        targetId: userId,
      },
      tx,
    );
  });
}

/** Only a track somebody reported: an admin has no way to the rest of an artist's music. */
export async function streamForAdmin(trackId: string, range: string | null): Promise<Response> {
  const [audio] = await db()
    .select({
      workspaceId: trackAudio.workspaceId,
      storageKey: trackAudio.storageKey,
      streamKey: trackAudio.streamKey,
    })
    .from(trackAudio)
    .innerJoin(
      poolEntry,
      and(
        eq(poolEntry.workspaceId, trackAudio.workspaceId),
        eq(poolEntry.trackId, trackAudio.trackId),
      ),
    )
    .innerJoin(
      poolReport,
      and(eq(poolReport.workspaceId, poolEntry.workspaceId), eq(poolReport.entryId, poolEntry.id)),
    )
    .where(and(eq(trackAudio.trackId, trackId), hasPlayableFile, aboutTrack))
    .limit(1);
  if (!audio) return unavailableResponse();
  const { workspaceId, streamKey, storageKey } = audio;
  return counted(
    workspaceId,
    await audioResponse(
      { storageKey: streamKey ?? storageKey, contentType: AUDIO_CONTENT_TYPES.mp3 },
      range,
    ),
  );
}
