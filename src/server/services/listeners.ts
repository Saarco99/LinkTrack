import "server-only";
import { and, asc, desc, eq, inArray, isNull, not, sql, type SQL } from "drizzle-orm";
import { env } from "@/lib/env";
import { db } from "@/server/db/client";
import {
  artistProfile,
  downloadMark,
  listenerProfile,
  poolBlock,
  poolChat,
  poolChatBlock,
  poolDownload,
  poolEntry,
  poolHidden,
  poolInboxEmail,
  poolKeep,
  poolListen,
  poolMessage,
  poolNotification,
  poolReaction,
  poolReport,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { knownGenres, type Genre } from "@/server/domain/genres";
import type { ListenerProfileInput, ListenerRole } from "@/server/domain/listener-profile";
import { poolOpenTo } from "@/server/domain/pool-access";
import type { Side } from "@/server/domain/pool-chat";
import { LISTENER_NEWS } from "@/server/domain/pool-news";
import { forgetListenerMarks } from "@/server/repositories/download-marks";
import { keepTotalsOf } from "@/server/repositories/pool-totals";
import {
  listAllPrivateTracks,
  titlesOfPrivateTracks,
} from "@/server/repositories/private-pool-access";
import { titlesOfOwnTracks } from "@/server/repositories/tracks";
import { forgetTester, isTester } from "@/server/repositories/testers";
import { notificationData } from "./phone-devices";
import { privatePoolsData } from "./private-pool-data";
import { privateDownloadsOf } from "./private-pool-downloads";
import { lockPoolsOf } from "./private-pools";

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** Leaving needs a sign-in from the last day, not a forgotten session. */
const FRESH_SESSION_MS = 24 * 60 * 60 * 1000;

export interface ListenerProfile {
  publicName: string;
  role: ListenerRole;
  genres: Genre[];
  feedLearns: boolean;
}

export function poolIsOff(): boolean {
  return env().POOL_MODE === "off";
}

/** Whether to tell somebody about the pool who is not signed in: testers got the address. */
export function poolIsOpenToEverybody(): boolean {
  return env().POOL_MODE === "open";
}

/**
 * Whether the pool exists for this address. Until it opens, only for the
 * testers: those in the settings, and those an admin added.
 */
export async function poolIsOpenTo(
  email: string,
  reader: Pick<Transaction, "select"> = db(),
): Promise<boolean> {
  const { POOL_MODE: mode, POOL_TESTERS: testers } = env();
  if (poolOpenTo(email, { mode, testers })) return true;
  return mode === "testers" && isTester(email, "pool", reader);
}

/** Whether the pool is there for this account. Google may sign in an address that it has not confirmed. */
export const poolIsThereFor = async (
  account: { email: string; emailVerified: boolean },
  reader?: Pick<Transaction, "select">,
): Promise<boolean> => account.emailVerified && poolIsOpenTo(account.email, reader);

/** Why an admin shut this account out of the pool, or null. */
export async function poolBlockReason(userId: string): Promise<string | null> {
  const [row] = await db()
    .select({ reason: poolBlock.reason })
    .from(poolBlock)
    .where(eq(poolBlock.userId, userId));
  return row?.reason ?? null;
}

export async function getListenerProfile(userId: string): Promise<ListenerProfile | null> {
  const [row] = await db()
    .select({
      publicName: listenerProfile.publicName,
      role: listenerProfile.role,
      genres: listenerProfile.genres,
      feedLearns: listenerProfile.feedLearns,
    })
    .from(listenerProfile)
    .where(eq(listenerProfile.userId, userId));
  return row ? { ...row, genres: knownGenres(row.genres) } : null;
}

/** Creates the listener side of the account, or changes it. */
export async function saveListenerProfile(
  userId: string,
  profile: ListenerProfileInput,
): Promise<void> {
  await db()
    .insert(listenerProfile)
    .values({ userId, ...profile })
    .onConflictDoUpdate({
      target: listenerProfile.userId,
      set: { ...profile, updatedAt: new Date() },
    });
}

/**
 * The account, its listener side and what it did in the pools, for "Download my
 * data". With the workspace of an artist, also what listeners and they wrote.
 */
export async function listenerData(userId: string, workspaceId: string | null = null) {
  const [row] = await db()
    .select({
      account: {
        name: user.name,
        email: user.email,
        emailConfirmed: user.emailVerified,
        createdAt: user.createdAt,
      },
      listener: {
        publicName: listenerProfile.publicName,
        role: listenerProfile.role,
        genres: listenerProfile.genres,
        feedLearns: listenerProfile.feedLearns,
        promisedNotToRecordAt: listenerProfile.promisedAt,
        createdAt: listenerProfile.createdAt,
        updatedAt: listenerProfile.updatedAt,
      },
    })
    .from(user)
    .leftJoin(listenerProfile, eq(listenerProfile.userId, user.id))
    .where(eq(user.id, userId));
  if (!row) return null;
  const heard = await db()
    .select({
      day: poolListen.day,
      track: poolEntry.title,
      listenedMs: poolListen.listenedMs,
      wasOnTheScreen: sql<boolean>`${poolListen.shown} or ${poolListen.played}`,
      countedAsPlay: poolListen.played,
      heardPercent: poolListen.depth,
      bytesReceived: poolListen.bytesServed,
      ofTheFullTrack: poolListen.fullBytes,
      countedInWherePeopleStop: sql<boolean>`${poolListen.shortCurve} is not null or ${poolListen.fullCurve} is not null`,
    })
    .from(poolListen)
    .innerJoin(
      poolEntry,
      and(eq(poolEntry.workspaceId, poolListen.workspaceId), eq(poolEntry.id, poolListen.entryId)),
    )
    .where(eq(poolListen.userId, userId))
    .orderBy(asc(poolListen.day), asc(poolEntry.title));
  const pressed = await db()
    .select({
      track: poolEntry.title,
      likedAt: poolReaction.likedAt,
      wouldPlayAt: poolReaction.wouldPlayAt,
    })
    .from(poolReaction)
    .innerJoin(
      poolEntry,
      and(
        eq(poolEntry.workspaceId, poolReaction.workspaceId),
        eq(poolEntry.id, poolReaction.entryId),
      ),
    )
    .where(eq(poolReaction.userId, userId))
    .orderBy(asc(poolEntry.title), asc(poolEntry.id));
  const kept = await db()
    .select({ track: poolEntry.title, keptAt: poolKeep.keptAt })
    .from(poolKeep)
    .innerJoin(
      poolEntry,
      and(eq(poolEntry.workspaceId, poolKeep.workspaceId), eq(poolEntry.id, poolKeep.entryId)),
    )
    .where(eq(poolKeep.userId, userId))
    .orderBy(asc(poolKeep.keptAt), asc(poolKeep.entryId));
  const downloaded = await db()
    .select({ track: poolEntry.title, downloadedAt: poolDownload.downloadedAt })
    .from(poolDownload)
    .innerJoin(
      poolEntry,
      and(
        eq(poolEntry.workspaceId, poolDownload.workspaceId),
        eq(poolEntry.id, poolDownload.entryId),
      ),
    )
    .where(eq(poolDownload.userId, userId))
    .orderBy(asc(poolDownload.downloadedAt), asc(poolDownload.id));
  const markedCopies = await markedCopiesOf(userId);
  // By the title it had in the pool: its artist may call it something else now.
  const notForMe = await db()
    .selectDistinctOn([poolHidden.trackId], {
      track: poolEntry.title,
      pressedAt: poolHidden.createdAt,
    })
    .from(poolHidden)
    .innerJoin(
      poolEntry,
      and(
        eq(poolEntry.workspaceId, poolHidden.workspaceId),
        eq(poolEntry.trackId, poolHidden.trackId),
      ),
    )
    .where(eq(poolHidden.userId, userId))
    .orderBy(asc(poolHidden.trackId), desc(poolEntry.startsAt));
  const reports = await db()
    .select({
      sentAt: poolReport.createdAt,
      about: sql<
        "track" | "message"
      >`case when ${poolReport.aboutMessage} then 'message' else 'track' end`,
      track: poolEntry.title,
      message: poolReport.message,
      reason: poolReport.reason,
      words: poolReport.words,
      decision: poolReport.decision,
    })
    .from(poolReport)
    .leftJoin(
      poolEntry,
      and(eq(poolEntry.workspaceId, poolReport.workspaceId), eq(poolEntry.id, poolReport.entryId)),
    )
    .where(eq(poolReport.reporterUserId, userId))
    .orderBy(asc(poolReport.createdAt));
  const notifications = await db()
    .select({
      kind: poolNotification.kind,
      track: poolEntry.title,
      number: poolNotification.number,
      createdAt: poolNotification.createdAt,
      readAt: poolNotification.readAt,
    })
    .from(poolNotification)
    .innerJoin(poolEntry, eq(poolEntry.id, poolNotification.entryId))
    .where(eq(poolNotification.userId, userId))
    .orderBy(asc(poolNotification.createdAt), asc(poolNotification.id));
  const [inboxEmail] = await db()
    .select({ turnedOffAt: poolInboxEmail.turnedOffAt, lastSentAt: poolInboxEmail.lastSentAt })
    .from(poolInboxEmail)
    .where(eq(poolInboxEmail.userId, userId));
  const chats = await chatsWithArtists(userId);
  const chatsWithListeners = workspaceId === null ? [] : await chatsWithListenersOf(workspaceId);
  const downloadedByListeners = workspaceId === null ? [] : await downloadsOf(workspaceId);
  const downloadedInPrivatePools =
    workspaceId === null ? [] : await privateDownloadsOf(workspaceId);
  const blockedWithoutChat = workspaceId === null ? [] : await blocksWithoutChat(workspaceId);
  const email = inboxEmail ?? { turnedOffAt: null, lastSentAt: null };
  return {
    ...row,
    heard,
    pressed,
    kept,
    downloaded,
    markedCopies,
    notForMe,
    chats,
    chatsWithListeners,
    downloadedByListeners,
    downloadedInPrivatePools,
    blockedWithoutChat,
    notifications,
    inboxEmail: email,
    phoneNotifications: await notificationData(userId),
    privatePools: await privatePoolsData(userId),
    reports,
  };
}

/**
 * Every track with a copy that leads to this account, which outlasts the
 * downloads. A copy from the track pool has the title it had there. One from a
 * private pool has a title only while they can hear the track: it may have been
 * given one since that nobody knows yet (ADR-0012, section 5).
 */
async function markedCopiesOf(userId: string): Promise<{ track: string | null }[]> {
  const lastUsed = sql`coalesce(${downloadMark.lastDownloadedAt}, ${downloadMark.createdAt})`;
  const marks = await db()
    .selectDistinctOn([downloadMark.trackId], {
      trackId: downloadMark.trackId,
      titleInTrackPool: poolEntry.title,
    })
    .from(downloadMark)
    .leftJoin(
      poolEntry,
      and(
        eq(poolEntry.workspaceId, downloadMark.workspaceId),
        eq(poolEntry.trackId, downloadMark.trackId),
        sql`${lastUsed} >= ${poolEntry.startsAt}`,
        sql`${lastUsed} < least(${poolEntry.closedAt}, ${poolEntry.endsAt})`,
      ),
    )
    .where(eq(downloadMark.listenerUserId, userId))
    .orderBy(asc(downloadMark.trackId), desc(poolEntry.startsAt));
  const heard = new Map(
    (await listAllPrivateTracks(userId)).map(({ trackId, title }) => [trackId, title]),
  );
  return marks.map(({ trackId, titleInTrackPool }) => ({
    track: titleInTrackPool ?? heard.get(trackId) ?? null,
  }));
}

/** Who downloaded this artist's tracks in the pool, as the artist sees them. */
async function downloadsOf(workspaceId: string) {
  return db()
    .select({
      track: poolEntry.title,
      listener: listenerProfile.publicName,
      role: listenerProfile.role,
      downloadedAt: poolDownload.downloadedAt,
    })
    .from(poolDownload)
    .innerJoin(poolEntry, eq(poolEntry.id, poolDownload.entryId))
    .innerJoin(listenerProfile, eq(listenerProfile.userId, poolDownload.userId))
    .where(eq(poolDownload.workspaceId, workspaceId))
    .orderBy(asc(poolDownload.downloadedAt), asc(poolDownload.id));
}

/** What this listener and artists wrote to each other. */
async function chatsWithArtists(userId: string) {
  const mine = eq(poolChat.listenerUserId, userId);
  const chats = await db()
    .select({
      id: poolChat.id,
      artist: artistProfile.displayName,
      startedAt: poolChat.createdAt,
      emailSharedAt: poolChat.emailSharedAt,
      blockedByYouAt: poolChat.listenerBlockedAt,
    })
    .from(poolChat)
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, poolChat.workspaceId))
    .where(mine)
    .orderBy(asc(poolChat.createdAt), asc(poolChat.id));
  return withMessages(chats, mine, { listener: "you", artist: "artist" }, (trackIds) =>
    titlesOfPrivateTracks(userId, trackIds),
  );
}

/** The same from the artist's side. The listener's address is not theirs to take along. */
async function chatsWithListenersOf(workspaceId: string) {
  const theirs = eq(poolChat.workspaceId, workspaceId);
  const chats = await db()
    .select({
      id: poolChat.id,
      listener: listenerProfile.publicName,
      role: listenerProfile.role,
      startedAt: poolChat.createdAt,
      blockedByYouAt: poolChat.artistBlockedAt,
    })
    .from(poolChat)
    .innerJoin(listenerProfile, eq(listenerProfile.userId, poolChat.listenerUserId))
    .where(theirs)
    .orderBy(asc(poolChat.createdAt), asc(poolChat.id));
  return withMessages(chats, theirs, { listener: "listener", artist: "you" }, (trackIds) =>
    titlesOfOwnTracks(workspaceId, trackIds),
  );
}

/**
 * The artist's blocks that no chat shows any more. Without a name: whoever
 * left the pool and came back did not write to this artist again.
 */
async function blocksWithoutChat(workspaceId: string): Promise<{ blockedAt: Date }[]> {
  return db()
    .select({ blockedAt: poolChatBlock.createdAt })
    .from(poolChatBlock)
    .leftJoin(
      poolChat,
      and(
        eq(poolChat.workspaceId, poolChatBlock.workspaceId),
        eq(poolChat.listenerUserId, poolChatBlock.userId),
      ),
    )
    .where(and(eq(poolChatBlock.workspaceId, workspaceId), isNull(poolChat.id)))
    .orderBy(asc(poolChatBlock.createdAt));
}

async function withMessages<Chat extends { id: string }>(
  chats: Chat[],
  whose: SQL,
  names: Record<Side, string>,
  /** Of tracks in private pools, as this side reads them in the chat. */
  titlesOf: (trackIds: string[]) => Promise<Map<string, string>>,
) {
  const isArtists = names.artist === "you";
  const messages = await db()
    .select({
      chatId: poolMessage.chatId,
      fromArtist: poolMessage.fromArtist,
      track: poolEntry.title,
      privateTrackId: poolMessage.trackId,
      text: poolMessage.body,
      asksForDownload: poolMessage.asksDownload,
      allowedAt: poolMessage.allowedAt,
      declinedAt: poolMessage.declinedAt,
      sentAt: poolMessage.createdAt,
      deletedByUsAt: poolMessage.removedAt,
    })
    .from(poolMessage)
    .innerJoin(poolChat, eq(poolChat.id, poolMessage.chatId))
    .leftJoin(poolEntry, eq(poolEntry.id, poolMessage.entryId))
    .where(whose)
    .orderBy(asc(poolMessage.createdAt), asc(poolMessage.id));
  const titles = await titlesOf([
    ...new Set(messages.flatMap(({ privateTrackId }) => privateTrackId ?? [])),
  ]);
  const messagesOf = Map.groupBy(messages, ({ chatId }) => chatId);
  return chats.map(({ id, ...chat }) => ({
    ...chat,
    messages: (messagesOf.get(id) ?? []).map(
      ({ fromArtist, text, asksForDownload, allowedAt, declinedAt, sentAt, ...rest }) => ({
        from: names[fromArtist ? "artist" : "listener"],
        track: rest.track ?? titles.get(rest.privateTrackId ?? "") ?? null,
        text,
        ...(asksForDownload ? { asksForDownload, allowedAt } : {}),
        // The listener is not told of a "Not now", here neither.
        ...(asksForDownload && isArtists ? { declinedAt } : {}),
        sentAt,
        deletedByUsAt: rest.deletedByUsAt,
      }),
    ),
  }));
}

export type LeavePoolResult =
  { ok: true; accountDeleted: boolean } | { ok: false; code: "sign_in_again" };

/**
 * Deletes the listener side at once. The account goes with it when it has
 * nothing else; an artist's account, music and contacts stay.
 */
export async function leavePool(input: {
  userId: string;
  signedInAt: Date;
  now?: Date;
}): Promise<LeavePoolResult> {
  const now = input.now ?? new Date();
  if (now.getTime() - input.signedInAt.getTime() > FRESH_SESSION_MS) {
    return { ok: false, code: "sign_in_again" };
  }
  return db().transaction(async (tx) => {
    await lockPoolsOf(tx, input.userId);
    // A new workspace needs this row, so none can be added in between.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, input.userId)).for("update");
    // Listening or a press that is being saved now is waited for, and then counted.
    await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, input.userId))
      .for("update");
    await keepTotalsOf(tx, input.userId);
    await clearReportedWords(tx, input.userId);
    await forgetListenerMarks(tx, input.userId);
    const [membership] = await tx
      .select({ workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(eq(workspaceMember.userId, input.userId))
      .limit(1);
    if (membership) {
      await tx.delete(listenerProfile).where(eq(listenerProfile.userId, input.userId));
      await tx
        .delete(poolNotification)
        .where(
          and(
            eq(poolNotification.userId, input.userId),
            inArray(poolNotification.kind, [...LISTENER_NEWS]),
          ),
        );
    } else {
      const [gone] = await tx
        .delete(user)
        .where(eq(user.id, input.userId))
        .returning({ email: user.email });
      if (gone) await forgetTester(gone.email, tx);
    }
    return { ok: true, accountDeleted: !membership };
  });
}

/**
 * What a listener wrote goes with them, also where it was reported. A report
 * stays for whoever decides about it, without their name on it.
 */
async function clearReportedWords(tx: Transaction, userId: string): Promise<void> {
  const byListener = not(poolReport.messageFromArtist);
  await tx
    .update(poolReport)
    .set({ message: null, messagesBefore: null, writerUserId: null })
    .where(and(eq(poolReport.writerUserId, userId), byListener));
  // The talk before an artist's message has their words in it, too. Reports
  // that they made as an artist keep the name.
  await tx
    .update(poolReport)
    .set({ messagesBefore: null, reporterUserId: null })
    .where(
      and(
        eq(poolReport.reporterUserId, userId),
        sql`${poolReport.messageFromArtist} is distinct from false`,
      ),
    );
}
