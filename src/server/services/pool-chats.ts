import "server-only";
import {
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { db } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/errors";
import {
  artistProfile,
  contact,
  listenerProfile,
  poolBlock,
  poolChat,
  poolChatBlock,
  poolEntry,
  poolMessage,
  poolNotification,
  poolReport,
  track,
  trackAudio,
  user,
  workspace,
} from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { contactRoles, type ContactRole } from "@/server/domain/contacts/contact-options";
import { normalizeEmail } from "@/server/domain/contacts/normalize";
import type { ListenerRole } from "@/server/domain/listener-profile";
import {
  CHAT_MONTHS,
  IN_A_ROW,
  isUnread,
  whyNotStart,
  whyNotWrite,
  type Side,
  type StartProblem,
  type WriteProblem,
} from "@/server/domain/pool-chat";
import { createContact } from "@/server/repositories/contacts";
import {
  findPrivateTrack,
  takesPartNow,
  titlesOfPrivateTracks,
} from "@/server/repositories/private-pool-access";
import { ownerShutOutOf } from "@/server/repositories/shut-out";
import { titlesOfOwnTracks } from "@/server/repositories/tracks";
import { poolIsThereFor } from "./listeners";
import { canBeHeard, titleForListener } from "./pool";
import { lockForListener } from "./pool-results";
import { takesMessages } from "./private-pool-tracks";

/*
 * Chats between listeners and artists (ADR-0008 section 4). Every function
 * takes who asks, and its queries find only chats of that person: as the
 * listener, or as a member of the artist's workspace. A chat of others gets
 * the same answer as one that does not exist.
 */

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
type Executor = Pick<Transaction, "select">;

/** Who asks. Somebody who is an artist and a listener has both kinds of chats. */
export interface ChatReader {
  userId: string;
  /** The workspace they are a member of, or null. */
  workspaceId: string | null;
}

export const MESSAGES_SHOWN = 50;
export const CHATS_PAGE_SIZE = 20;

/** Where a question for a download stands. A listener only ever reads "waiting" or "allowed". */
export type QuestionState =
  | "waiting"
  | "allowed"
  | "declined"
  /** The track has left the pool, or nobody may download it any more. */
  | "over";

export interface ChatMessage {
  id: string;
  from: Side;
  /** Null when an admin deleted the words. */
  text: string | null;
  /** The listener asks for a download of the track; null for a message that asks for nothing. */
  question: QuestionState | null;
  at: string;
  /** The track it was written from. */
  track: string | null;
  /** The reader reported it and waits for a decision. */
  reported: boolean;
}

export interface ChatView {
  /** Null before the first message: the chat is made with it. */
  id: string | null;
  /** Which side the reader is on. */
  side: Side;
  /** The other person. Null when their name is withheld. */
  name: string | null;
  /** The listener's, for the artist. */
  role: ListenerRole | null;
  /** For the artist: the listener's address, while they share it. */
  email: string | null;
  /** For the artist: their contact with this address. */
  contactId: string | null;
  /** For the listener: the artist sees their address now. */
  sharesEmail: boolean;
  youBlocked: boolean;
  /** Why the reader cannot write now. */
  problem: WriteProblem | StartProblem | null;
  /** The oldest first. */
  messages: ChatMessage[];
  hasOlder: boolean;
}

const mine = ({ userId, workspaceId }: ChatReader): SQL | undefined =>
  or(
    eq(poolChat.listenerUserId, userId),
    workspaceId === null ? undefined : eq(poolChat.workspaceId, workspaceId),
  );

/** The account is suspended, or may not use the pool. In a query that joins `user`. */
export const isShutOut = sql<boolean>`(${user.suspendedAt} is not null
  or exists (select 1 from ${poolBlock} where ${poolBlock.userId} = ${user.id}))`;

const CHAT = {
  id: poolChat.id,
  workspaceId: poolChat.workspaceId,
  listenerUserId: poolChat.listenerUserId,
  artistReadAt: poolChat.artistReadAt,
  listenerReadAt: poolChat.listenerReadAt,
  artistBlockedAt: poolChat.artistBlockedAt,
  listenerBlockedAt: poolChat.listenerBlockedAt,
  emailSharedAt: poolChat.emailSharedAt,
  lastMessageAt: poolChat.lastMessageAt,
  artistName: artistProfile.displayName,
  artistShutOut: ownerShutOutOf(poolChat.workspaceId),
  listenerName: listenerProfile.publicName,
  listenerRole: listenerProfile.role,
  listenerEmail: user.email,
  listenerShutOut: isShutOut,
};

const chats = (reader: Executor) =>
  reader
    .select(CHAT)
    .from(poolChat)
    .innerJoin(listenerProfile, eq(listenerProfile.userId, poolChat.listenerUserId))
    .innerJoin(user, eq(user.id, poolChat.listenerUserId))
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, poolChat.workspaceId));
type Chat = Awaited<ReturnType<typeof chats>>[number];

async function findChat(reader: Executor, who: ChatReader, chatId: string): Promise<Chat | null> {
  const [chat] = await chats(reader).where(and(eq(poolChat.id, chatId), mine(who)));
  return chat ?? null;
}

/** The chat, held: two changes at once wait for each other. Read after the wait. */
async function holdChat(tx: Transaction, who: ChatReader, chatId: string): Promise<Chat | null> {
  await tx
    .select({ id: poolChat.id })
    .from(poolChat)
    .where(and(eq(poolChat.id, chatId), mine(who)))
    .for("update");
  return findChat(tx, who, chatId);
}

const READ_AT = { artist: "artistReadAt", listener: "listenerReadAt" } as const;
const fromSide = (fromArtist: boolean): Side => (fromArtist ? "artist" : "listener");
const sideOf = (chat: { listenerUserId: string }, who: ChatReader): Side =>
  chat.listenerUserId === who.userId ? "listener" : "artist";
const blockedBy = (chat: { artistBlockedAt: Date | null; listenerBlockedAt: Date | null }) => ({
  artist: chat.artistBlockedAt !== null,
  listener: chat.listenerBlockedAt !== null,
});

/**
 * Chats are there for an account that some pool is there for: the one for
 * everybody, or private ones.
 */
export const chatsAreThereFor = async (
  account: { userId: string; email: string; emailVerified: boolean },
  reader: Executor = db(),
): Promise<boolean> =>
  (await poolIsThereFor(account, reader)) || (await takesPartNow(account.userId, reader));

/**
 * What has to be there for somebody who writes from this stay in the track
 * pool, or from none: a private pool is no way to the tracks of the other one.
 */
const thereToWriteFrom = (entryId: string | null) =>
  entryId === null ? chatsAreThereFor : poolIsThereFor;

/** Whether chats are there for an account, and whether it is shut out, by the database. */
async function standingOf(
  reader: Executor,
  userId: string,
  isThereFor = chatsAreThereFor,
): Promise<{ poolOpen: boolean; shutOut: boolean }> {
  const [account] = await reader
    .select({ email: user.email, emailVerified: user.emailVerified, shutOut: isShutOut })
    .from(user)
    .where(eq(user.id, userId));
  if (!account) return { poolOpen: false, shutOut: true };
  return {
    poolOpen: await isThereFor({ userId, ...account }, reader),
    shutOut: account.shutOut,
  };
}

async function problemOf(
  reader: Executor,
  chat: Chat,
  who: ChatReader,
  /** The stay in the track pool that they write from now. */
  entryId: string | null = null,
): Promise<WriteProblem | null> {
  const side = sideOf(chat, who);
  const isThereFor = thereToWriteFrom(entryId);
  const { poolOpen, shutOut } = await standingOf(reader, who.userId, isThereFor);
  const newest = await reader
    .select({ fromArtist: poolMessage.fromArtist, allowedAt: poolMessage.allowedAt })
    .from(poolMessage)
    .where(eq(poolMessage.chatId, chat.id))
    .orderBy(desc(poolMessage.createdAt), desc(poolMessage.id))
    .limit(IN_A_ROW);
  return whyNotWrite({
    side,
    poolOpen,
    shutOut: shutOut || (side === "artist" && chat.artistShutOut),
    otherShutOut: side === "artist" ? chat.listenerShutOut : chat.artistShutOut,
    blockedBy: blockedBy(chat),
    // For the listener a yes is an answer, also without a word next to it.
    newest: newest.map(({ fromArtist, allowedAt }) =>
      fromSide(fromArtist || (side === "listener" && allowedAt !== null)),
    ),
  });
}

/** An artist reads the title as it is now, a listener as their own lists have it. */
const trackTitle = (side: Side) =>
  side === "artist" ? sql<string | null>`${track.title}` : titleForListener;

function questionState(
  message: {
    asksDownload: boolean;
    allowedAt: Date | null;
    declinedAt: Date | null;
    canDownload: boolean;
  },
  side: Side,
): QuestionState | null {
  if (!message.asksDownload) return null;
  // Both know of a yes, so its end gives nothing away.
  if (message.allowedAt !== null) return message.canDownload ? "allowed" : "over";
  // "Not now" is not told, and neither is anything that would give it away.
  if (side === "listener") return "waiting";
  if (!message.canDownload) return "over";
  return message.declinedAt === null ? "waiting" : "declined";
}

/** What this side reads of the tracks in private pools that these messages were written from. */
async function privateTitles(
  chat: Chat,
  side: Side,
  trackIds: readonly (string | null)[],
): Promise<(trackId: string | null) => string | null> {
  const ids = [...new Set(trackIds.filter((id) => id !== null))];
  const titles =
    side === "listener"
      ? await titlesOfPrivateTracks(chat.listenerUserId, ids)
      : await titlesOfOwnTracks(chat.workspaceId, ids);
  return (trackId) => (trackId === null ? null : (titles.get(trackId) ?? null));
}

async function messagesOf(
  chat: Chat,
  side: Side,
  before: string | null,
): Promise<{ messages: ChatMessage[]; hasOlder: boolean }> {
  const place = sql`(${poolMessage.createdAt}, ${poolMessage.id})`;
  const edge = sql`(select edge.created_at, edge.id from ${poolMessage} as edge
    where edge.id = ${before} and edge.chat_id = ${chat.id})`;
  const rows = await db()
    .select({
      id: poolMessage.id,
      fromArtist: poolMessage.fromArtist,
      text: poolMessage.body,
      at: poolMessage.createdAt,
      asksDownload: poolMessage.asksDownload,
      allowedAt: poolMessage.allowedAt,
      declinedAt: poolMessage.declinedAt,
      canDownload: sql<boolean>`coalesce(${canBeHeard} and ${poolEntry.downloads} <> 'nobody', false)`,
      track: trackTitle(side),
      privateTrackId: poolMessage.trackId,
      reported: sql<boolean>`exists (
        select 1 from ${poolReport}
        where ${poolReport.messageId} = ${poolMessage.id} and ${poolReport.decidedAt} is null)`,
    })
    .from(poolMessage)
    .leftJoin(poolEntry, eq(poolEntry.id, poolMessage.entryId))
    .leftJoin(track, eq(track.id, poolEntry.trackId))
    .leftJoin(trackAudio, eq(trackAudio.trackId, track.id))
    .where(
      and(eq(poolMessage.chatId, chat.id), before === null ? undefined : sql`${place} < ${edge}`),
    )
    .orderBy(desc(poolMessage.createdAt), desc(poolMessage.id))
    .limit(MESSAGES_SHOWN + 1);
  const titleOf = await privateTitles(
    chat,
    side,
    rows.map(({ privateTrackId }) => privateTrackId),
  );
  return {
    hasOlder: rows.length > MESSAGES_SHOWN,
    messages: rows
      .slice(0, MESSAGES_SHOWN)
      .reverse()
      .map(({ id, fromArtist, text, track: title, privateTrackId, at, reported, ...asked }) => {
        const from = fromSide(fromArtist);
        return {
          id,
          from,
          text,
          track: title ?? titleOf(privateTrackId),
          at: at.toISOString(),
          question: questionState(asked, side),
          // Nobody reads here that their own message was reported.
          reported: reported && from !== side,
        };
      }),
  };
}

async function contactWith(workspaceId: string, email: string): Promise<string | null> {
  const address = normalizeEmail(email);
  if (!address.ok) return null;
  const [found] = await db()
    .select({ id: contact.id })
    .from(contact)
    .where(
      and(
        eq(contact.workspaceId, workspaceId),
        eq(contact.emailNormalized, address.value.normalized),
      ),
    )
    // The error of a query names its values, and Next.js writes it in the log.
    .catch((error: unknown) => {
      throw new Error(`looking for a contact failed (${pgErrorCode(error) ?? "unknown"})`);
    });
  return found?.id ?? null;
}

/** The address, only while the listener shares it and may use the pool. */
const sharedAddress = (chat: Chat): string | null =>
  chat.emailSharedAt !== null && !chat.listenerShutOut ? chat.listenerEmail : null;

/** The other person's name as this side reads it. */
const nameFor = (side: Side, chat: Chat): string | null =>
  side === "artist" ? chat.listenerName : chat.artistShutOut ? null : chat.artistName;

async function viewOf(chat: Chat, who: ChatReader, before: string | null): Promise<ChatView> {
  const side = sideOf(chat, who);
  const isArtist = side === "artist";
  const email = isArtist ? sharedAddress(chat) : null;
  const [talk, problem, contactId] = await Promise.all([
    messagesOf(chat, side, before),
    problemOf(db(), chat, who),
    email === null ? null : contactWith(chat.workspaceId, email),
  ]);
  return {
    id: chat.id,
    side,
    name: nameFor(side, chat),
    role: isArtist ? chat.listenerRole : null,
    email,
    contactId,
    sharesEmail: !isArtist && chat.emailSharedAt !== null,
    youBlocked: blockedBy(chat)[side],
    problem,
    ...talk,
  };
}

/** One chat with its newest messages, or with those just before the message `before`. */
export async function readChat(
  who: ChatReader,
  chatId: string,
  before: string | null = null,
): Promise<ChatView | null> {
  const chat = await findChat(db(), who, chatId);
  return chat && viewOf(chat, who, before);
}

/** Why a listener cannot start a chat with this artist, whom they have none with. */
async function whyNotStartNow(
  reader: Executor,
  userId: string,
  { workspaceId, takesMessages, entryId }: Omit<About, "trackId">,
): Promise<WriteProblem | StartProblem | null> {
  const { poolOpen, shutOut } = await standingOf(reader, userId, thereToWriteFrom(entryId));
  if (shutOut) return "shut_out";
  if (!poolOpen) return "closed";
  // The artist blocked them in a chat that is gone since.
  const [block] = await reader
    .select({ userId: poolChatBlock.userId })
    .from(poolChatBlock)
    .where(and(eq(poolChatBlock.workspaceId, workspaceId), eq(poolChatBlock.userId, userId)));
  if (block) return "over";
  const [today] = await reader
    .select({ chats: count() })
    .from(poolChat)
    .where(
      and(
        eq(poolChat.listenerUserId, userId),
        gt(poolChat.createdAt, sql`now() - interval '1 day'`),
      ),
    );
  return whyNotStart({ takesMessages, startedToday: today?.chats ?? 0 });
}

async function chatWith(
  reader: Executor,
  userId: string,
  workspaceId: string,
): Promise<string | null> {
  const [chat] = await reader
    .select({ id: poolChat.id })
    .from(poolChat)
    .where(and(eq(poolChat.workspaceId, workspaceId), eq(poolChat.listenerUserId, userId)));
  return chat?.id ?? null;
}

/** Where a listener writes from: a track in the pool, or a track's place in a private one. */
type From = { entryId: string } | { placeId: string };

/** What a message is about, and whether its artist takes messages from there. */
interface About {
  workspaceId: string;
  takesMessages: boolean;
  /** One of them, for the message. */
  entryId: string | null;
  trackId: string | null;
}

/** Null when they cannot hear it now, and for a track of their own. Holds the listener side. */
async function aboutFor(tx: Transaction, userId: string, from: From): Promise<About | null> {
  if ("entryId" in from) {
    const entry = await lockForListener(tx, userId, from.entryId);
    return entry && { ...entry, entryId: from.entryId, trackId: null };
  }
  await tx
    .select({ userId: listenerProfile.userId })
    .from(listenerProfile)
    .where(eq(listenerProfile.userId, userId))
    .for("key share");
  const place = await findPrivateTrack(userId, from.placeId, tx);
  // One that does not say so to anybody: why not would be an answer as well.
  if (!place || !takesMessages(place)) return null;
  const { workspaceId, trackId } = place;
  return { workspaceId, trackId, entryId: null, takesMessages: true };
}

/**
 * The chat with the artist of a track that the listener can hear now, or an
 * empty one that says whether they may start it. Null when they cannot hear
 * the track, or it is their own.
 */
export const chatFromTrack = (userId: string, entryId: string) => chatFrom(userId, { entryId });
/** The same for a track in a private pool, by its place there. */
export const chatFromPrivateTrack = (userId: string, placeId: string) =>
  chatFrom(userId, { placeId });

async function chatFrom(userId: string, from: From): Promise<ChatView | null> {
  const found = await db().transaction(async (tx) => {
    const about = await aboutFor(tx, userId, from);
    if (!about) return null;
    const chatId = await chatWith(tx, userId, about.workspaceId);
    if (chatId !== null) return { chatId };
    const [artist] = await tx
      .select({ name: artistProfile.displayName })
      .from(artistProfile)
      .where(eq(artistProfile.workspaceId, about.workspaceId));
    return {
      name: artist?.name ?? null,
      problem: await whyNotStartNow(tx, userId, about),
    };
  });
  if (!found) return null;
  if (found.chatId !== undefined) return readChat({ userId, workspaceId: null }, found.chatId);
  return {
    id: null,
    side: "listener",
    name: found.name,
    role: null,
    email: null,
    contactId: null,
    sharesEmail: false,
    youBlocked: false,
    problem: found.problem,
    messages: [],
    hasOlder: false,
  };
}

/** Nobody types that fast. It stops two accounts that answer each other without end. */
const sendLimiter = processState("pool-message-limit", () =>
  createRateLimiter({ limit: 30, windowMs: 60_000 }),
);

export type SendResult =
  | { ok: true; chatId: string }
  | { ok: false; code: "gone" | "too_fast" | WriteProblem | StartProblem };

/** The caller holds the chat, or has just made it. */
async function addMessage(
  tx: Transaction,
  chat: { id: string; workspaceId: string },
  message: {
    id?: string;
    side: Side;
    about: Pick<About, "entryId" | "trackId"> | null;
    text: string;
    asksDownload?: boolean;
  },
): Promise<void> {
  const [added] = await tx
    .insert(poolMessage)
    .values({
      id: message.id,
      chatId: chat.id,
      workspaceId: chat.workspaceId,
      fromArtist: message.side === "artist",
      entryId: message.about?.entryId,
      trackId: message.about?.trackId,
      body: message.text,
      asksDownload: message.asksDownload,
      // The time after the wait for the chat, so that messages stay in order.
      createdAt: sql`clock_timestamp()`,
    })
    .returning({ id: poolMessage.id });
  if (!added) throw new Error("message insert returned no row");
  const writtenAt = sql`(select ${poolMessage.createdAt} from ${poolMessage} where ${poolMessage.id} = ${added.id})`;
  await tx
    .update(poolChat)
    // Who writes has read what is there.
    .set({ lastMessageAt: writtenAt, [READ_AT[message.side]]: writtenAt })
    .where(eq(poolChat.id, chat.id));
}

/** Whether this side wrote this message in this chat before. */
async function isWritten(
  tx: Transaction,
  { id, chatId, side }: { id: string; chatId: string; side: Side },
): Promise<boolean> {
  const [found] = await tx
    .select({ id: poolMessage.id })
    .from(poolMessage)
    .where(
      and(
        eq(poolMessage.id, id),
        eq(poolMessage.chatId, chatId),
        eq(poolMessage.fromArtist, side === "artist"),
      ),
    );
  return found !== undefined;
}

/** The chat that this message of the listener is in, whether or not they can still hear the track. */
async function chatOfWritten(tx: Transaction, userId: string, id: string): Promise<string | null> {
  const [found] = await tx
    .select({ chatId: poolMessage.chatId })
    .from(poolMessage)
    .innerJoin(poolChat, eq(poolChat.id, poolMessage.chatId))
    .where(
      and(
        eq(poolMessage.id, id),
        eq(poolMessage.fromArtist, false),
        eq(poolChat.listenerUserId, userId),
      ),
    );
  return found?.chatId ?? null;
}

/** New chats and questions of one listener wait for each other, so the day's number holds. */
async function holdListener(tx: Transaction, userId: string): Promise<void> {
  await tx
    .select({ userId: listenerProfile.userId })
    .from(listenerProfile)
    .where(eq(listenerProfile.userId, userId))
    .for("no key update");
}

/** The caller holds the listener, and asked whether they may. */
async function startChat(tx: Transaction, listenerUserId: string, workspaceId: string) {
  const [chat] = await tx
    .insert(poolChat)
    .values({ workspaceId, listenerUserId })
    .returning({ id: poolChat.id, workspaceId: poolChat.workspaceId });
  if (!chat) throw new Error("chat insert returned no row");
  return chat;
}

/**
 * Writes in a chat, or to the artist of a track; then the first message makes
 * the chat. `entryId` or `placeId` is where the listener writes from. `id`
 * names the message, so that one sent again after a lost answer is there once.
 */
export async function sendMessage(
  who: ChatReader,
  input: { id?: string; text: string } & (
    | { chatId: string; entryId?: string | null; placeId?: string | null }
    | { chatId?: null; entryId: string; placeId?: null }
    | { chatId?: null; entryId?: null; placeId: string }
  ),
): Promise<SendResult> {
  if (!sendLimiter.hit(who.userId).allowed) return { ok: false, code: "too_fast" };
  const { id, text, entryId, placeId } = input;
  const from = entryId ? { entryId } : placeId ? { placeId } : null;
  return db().transaction(async (tx) => {
    if (input.chatId == null) {
      await holdListener(tx, who.userId);
      const written = id === undefined ? null : await chatOfWritten(tx, who.userId, id);
      if (written !== null) return { ok: true, chatId: written };
    }
    // Before the chat is held: leaving the pool holds the listener first, too.
    const about = from && (await aboutFor(tx, who.userId, from));
    const chatId = input.chatId ?? (about && (await chatWith(tx, who.userId, about.workspaceId)));
    if (chatId === null) {
      if (!about) return { ok: false, code: "gone" };
      const problem = await whyNotStartNow(tx, who.userId, about);
      if (problem) return { ok: false, code: problem };
      const chat = await startChat(tx, who.userId, about.workspaceId);
      await addMessage(tx, chat, { id, side: "listener", about, text });
      return { ok: true, chatId: chat.id };
    }
    // The rules are asked after the wait for the chat: of two messages at
    // once, the second one counts the first.
    const chat = await holdChat(tx, who, chatId);
    if (!chat) return { ok: false, code: "gone" };
    const side = sideOf(chat, who);
    if (id !== undefined && (await isWritten(tx, { id, chatId, side }))) {
      return { ok: true, chatId };
    }
    const problem = await problemOf(tx, chat, who, about?.entryId);
    if (problem) return { ok: false, code: problem };
    const namesTrack = about?.workspaceId === chat.workspaceId && about.takesMessages;
    await addMessage(tx, chat, { id, side, about: namesTrack ? about : null, text });
    return { ok: true, chatId };
  });
}

/**
 * "Ask for a download" (ADR-0008 section 6): a message in the chat with the
 * artist, which it starts when there is none. It follows the rules of
 * messages, but not the switch that turns them off for a track: this artist
 * wants to be asked. Once for each stay of a track; asked again, it stays as
 * it was.
 */
export async function askForDownload(
  userId: string,
  { entryId, words }: { entryId: string; words: string },
): Promise<SendResult | { ok: false; code: "open" }> {
  if (!sendLimiter.hit(userId).allowed) return { ok: false, code: "too_fast" };
  const who: ChatReader = { userId, workspaceId: null };
  return db().transaction(async (tx) => {
    await holdListener(tx, userId);
    const entry = await lockForListener(tx, userId, entryId);
    // Their artist opened it for everybody since the page was made.
    if (entry?.downloads === "everybody") return { ok: false, code: "open" };
    if (entry?.downloads !== "ask") return { ok: false, code: "gone" };
    const { workspaceId } = entry;
    const chatId = await chatWith(tx, userId, workspaceId);
    const chat = chatId === null ? null : await holdChat(tx, who, chatId);
    if (chat) {
      const [asked] = await tx
        .select({ id: poolMessage.id })
        .from(poolMessage)
        .where(
          and(
            eq(poolMessage.chatId, chat.id),
            eq(poolMessage.entryId, entryId),
            poolMessage.asksDownload,
          ),
        );
      if (asked) return { ok: true, chatId: chat.id };
    }
    const problem = chat
      ? await problemOf(tx, chat, who, entryId)
      : await whyNotStartNow(tx, userId, { workspaceId, takesMessages: true, entryId });
    if (problem) return { ok: false, code: problem };
    const talk = chat ?? (await startChat(tx, userId, workspaceId));
    const about = { entryId, trackId: null };
    await addMessage(tx, talk, { side: "listener", about, text: words, asksDownload: true });
    return { ok: true, chatId: talk.id };
  });
}

/**
 * The artist's "Allow" or "Not now". A yes is told to the listener, once; it
 * may also come after "Not now", which is never told. A yes that was given
 * stays: the artist ends downloads on the track's page. The chat it was in,
 * or null when there was nothing to answer.
 */
export async function answerDownload(
  who: ChatReader,
  { messageId, allow }: { messageId: string; allow: boolean },
): Promise<string | null> {
  const { workspaceId } = who;
  if (workspaceId === null) return null;
  return db().transaction(async (tx) => {
    const [found] = await tx
      .select({ chatId: poolMessage.chatId })
      .from(poolMessage)
      .where(
        and(
          eq(poolMessage.id, messageId),
          eq(poolMessage.workspaceId, workspaceId),
          poolMessage.asksDownload,
        ),
      );
    if (!found) return null;
    await holdSides(tx, who, found.chatId);
    const chat = await holdChat(tx, who, found.chatId);
    if (!chat || sideOf(chat, who) !== "artist") return null;
    const problem = await problemOf(tx, chat, who);
    if (problem !== null && problem !== "wait") return null;
    const [question] = await tx
      .select({ entryId: poolEntry.id, allowedAt: poolMessage.allowedAt })
      .from(poolMessage)
      .innerJoin(poolEntry, eq(poolEntry.id, poolMessage.entryId))
      .innerJoin(track, eq(track.id, poolEntry.trackId))
      .innerJoin(trackAudio, eq(trackAudio.trackId, track.id))
      .where(and(eq(poolMessage.id, messageId), canBeHeard, ne(poolEntry.downloads, "nobody")));
    if (!question) return null;
    if (question.allowedAt !== null) return chat.id;
    await tx
      .update(poolMessage)
      .set(allow ? { allowedAt: sql`now()`, declinedAt: null } : { declinedAt: sql`now()` })
      .where(eq(poolMessage.id, messageId));
    if (allow) {
      const { entryId } = question;
      await tx
        .insert(poolNotification)
        .values({ userId: chat.listenerUserId, kind: "download_allowed", workspaceId, entryId })
        .onConflictDoNothing();
    }
    return chat.id;
  });
}

/**
 * What the reader has not seen, of all their chats or of these. Nothing from
 * somebody an admin blocked: an advert in twenty chats would go on calling.
 */
async function unreadOf(
  who: ChatReader,
  chatIds?: readonly string[],
): Promise<{ chatId: string; at: Date }[]> {
  const readAt = sql<Date | null>`case when ${poolChat.listenerUserId} = ${who.userId}
    then ${poolChat.listenerReadAt} else ${poolChat.artistReadAt} end`.mapWith(
    poolChat.listenerReadAt,
  );
  const rows = await db()
    .select({
      chatId: poolChat.id,
      listenerUserId: poolChat.listenerUserId,
      artistBlockedAt: poolChat.artistBlockedAt,
      listenerBlockedAt: poolChat.listenerBlockedAt,
      artistShutOut: ownerShutOutOf(poolChat.workspaceId),
      listenerShutOut: isShutOut,
      readAt,
      at: poolMessage.createdAt,
      fromArtist: poolMessage.fromArtist,
      removedAt: poolMessage.removedAt,
    })
    .from(poolMessage)
    .innerJoin(poolChat, eq(poolChat.id, poolMessage.chatId))
    .innerJoin(user, eq(user.id, poolChat.listenerUserId))
    .where(
      and(
        mine(who),
        chatIds ? inArray(poolChat.id, [...chatIds]) : undefined,
        // Most chats are read to the end: their messages need no look.
        or(sql`${readAt} is null`, gt(poolChat.lastMessageAt, sql`${readAt}`)),
        or(sql`${readAt} is null`, gt(poolMessage.createdAt, sql`${readAt}`)),
      ),
    );
  return rows
    .filter((row) => {
      const side = sideOf(row, who);
      const otherShutOut = side === "artist" ? row.listenerShutOut : row.artistShutOut;
      const blocked = otherShutOut || Object.values(blockedBy(row)).includes(true);
      return isUnread(
        { from: fromSide(row.fromArtist), at: row.at, removed: row.removedAt !== null },
        { side, readAt: row.readAt, blocked },
      );
    })
    .map(({ chatId, at }) => ({ chatId, at }));
}

/** When each message was written that the reader has not seen. */
export const unreadMessages = async (who: ChatReader): Promise<Date[]> =>
  (await unreadOf(who)).map(({ at }) => at);

/** Everything up to this message is read. A later one, which came in meanwhile, stays new. */
export async function markChatRead(
  who: ChatReader,
  input: { chatId: string; messageId: string },
): Promise<void> {
  const chat = await findChat(db(), who, input.chatId);
  if (!chat) return;
  const side = READ_AT[sideOf(chat, who)];
  const seen = sql`(select ${poolMessage.createdAt} from ${poolMessage}
    where ${poolMessage.id} = ${input.messageId} and ${poolMessage.chatId} = ${chat.id})`;
  await db()
    .update(poolChat)
    // Without such a message, `greatest` keeps what is there.
    .set({ [side]: sql`greatest(${poolChat[side]}, ${seen})` })
    .where(and(eq(poolChat.id, chat.id), mine(who)));
}

export interface ChatSummary {
  id: string;
  side: Side;
  name: string | null;
  role: ListenerRole | null;
  /** The newest message; null in a chat where only the address was shared. */
  last: { from: Side; text: string | null; asksDownload: boolean } | null;
  at: Date;
  unread: number;
  /** Nobody can write, because one of the two said so. */
  blocked: boolean;
}

/** The reader's chats, the one with the newest message first. */
export async function listChats(
  who: ChatReader,
  page: number,
): Promise<{ chats: ChatSummary[]; hasMore: boolean }> {
  const found = await chats(db())
    .where(mine(who))
    .orderBy(desc(poolChat.lastMessageAt), poolChat.id)
    .limit(CHATS_PAGE_SIZE + 1)
    .offset((page - 1) * CHATS_PAGE_SIZE);
  const shown = found.slice(0, CHATS_PAGE_SIZE);
  if (shown.length === 0) return { chats: [], hasMore: false };
  const ids = shown.map(({ id }) => id);
  const [last, unread] = await Promise.all([
    db()
      .selectDistinctOn([poolMessage.chatId], {
        chatId: poolMessage.chatId,
        fromArtist: poolMessage.fromArtist,
        text: poolMessage.body,
        asksDownload: poolMessage.asksDownload,
      })
      .from(poolMessage)
      .where(inArray(poolMessage.chatId, ids))
      .orderBy(poolMessage.chatId, desc(poolMessage.createdAt), desc(poolMessage.id)),
    unreadOf(who, ids),
  ]);
  return {
    hasMore: found.length > CHATS_PAGE_SIZE,
    chats: shown.map((chat) => {
      const side = sideOf(chat, who);
      const newest = last.find(({ chatId }) => chatId === chat.id);
      return {
        id: chat.id,
        side,
        name: nameFor(side, chat),
        role: side === "artist" ? chat.listenerRole : null,
        last: newest
          ? {
              from: fromSide(newest.fromArtist),
              text: newest.text,
              asksDownload: newest.asksDownload,
            }
          : null,
        at: chat.lastMessageAt,
        unread: unread.filter(({ chatId }) => chatId === chat.id).length,
        blocked: Object.values(blockedBy(chat)).includes(true),
      };
    }),
  };
}

/**
 * For a change that names both sides, such as a block. They are held before
 * the chat, as when a listener leaves or a workspace is deleted, so neither
 * waits for the other.
 */
async function holdSides(tx: Transaction, who: ChatReader, chatId: string): Promise<void> {
  await tx
    .select({ id: poolChat.id })
    .from(poolChat)
    .innerJoin(workspace, eq(workspace.id, poolChat.workspaceId))
    .innerJoin(user, eq(user.id, poolChat.listenerUserId))
    .where(and(eq(poolChat.id, chatId), mine(who)))
    .for("key share", { of: [workspace, user] });
}

/** Changes a chat of this person. One that then has nothing in it goes. */
async function changeChat(
  who: ChatReader,
  chatId: string,
  change: (chat: Chat, tx: Transaction) => Promise<Partial<typeof poolChat.$inferInsert> | null>,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    await holdSides(tx, who, chatId);
    const chat = await holdChat(tx, who, chatId);
    const changed = chat && (await change(chat, tx));
    if (!changed) return false;
    const theChat = eq(poolChat.id, chatId);
    await tx.update(poolChat).set(changed).where(theChat);
    const { emailSharedAt, artistBlockedAt, listenerBlockedAt } = poolChat;
    await tx
      .delete(poolChat)
      .where(
        and(
          theChat,
          sql`num_nonnulls(${emailSharedAt}, ${artistBlockedAt}, ${listenerBlockedAt}) = 0`,
          sql`not exists (select 1 from ${poolMessage} where ${poolMessage.chatId} = ${poolChat.id})`,
        ),
      );
    return true;
  });
}

/**
 * Shows the listener's address to the artist, or takes it back. Taking it back
 * always works: also when they are blocked, or the pool is closed.
 */
export async function shareEmail(input: {
  userId: string;
  chatId: string;
  on: boolean;
}): Promise<boolean> {
  const who: ChatReader = { userId: input.userId, workspaceId: null };
  return changeChat(who, input.chatId, async (chat, tx) => {
    if (!input.on) return { emailSharedAt: null };
    const problem = await problemOf(tx, chat, who);
    if (problem !== null && problem !== "wait") return null;
    return { emailSharedAt: chat.emailSharedAt ?? new Date() };
  });
}

/**
 * Ends the talk for both, or lets it go on. Only who blocked can take it back.
 * The artist's block is also kept beside the chat, which goes when the
 * listener leaves the pool.
 */
export async function blockChat(
  who: ChatReader,
  input: { chatId: string; on: boolean },
): Promise<boolean> {
  return changeChat(who, input.chatId, async (chat, tx) => {
    if (sideOf(chat, who) === "artist") {
      const { workspaceId, listenerUserId: userId } = chat;
      if (input.on) {
        await tx.insert(poolChatBlock).values({ workspaceId, userId }).onConflictDoNothing();
      } else {
        await tx
          .delete(poolChatBlock)
          .where(and(eq(poolChatBlock.workspaceId, workspaceId), eq(poolChatBlock.userId, userId)));
      }
      return { artistBlockedAt: input.on ? (chat.artistBlockedAt ?? new Date()) : null };
    }
    if (!input.on) return { listenerBlockedAt: null };
    // Somebody they do not want to hear from does not keep their address.
    return { listenerBlockedAt: chat.listenerBlockedAt ?? new Date(), emailSharedAt: null };
  });
}

const CONTACT_ROLE = Object.fromEntries(contactRoles.map((role) => [role, role])) as Partial<
  Record<ListenerRole, ContactRole>
>;

/**
 * Saves a listener who shares their address as a contact of the artist, who
 * pressed the button. The contact's id, also when they were one before.
 */
export async function saveAsContact(who: ChatReader, chatId: string): Promise<string | null> {
  const chat = await findChat(db(), who, chatId);
  const email = chat && sideOf(chat, who) === "artist" ? sharedAddress(chat) : null;
  if (!chat || email === null) return null;
  const role = CONTACT_ROLE[chat.listenerRole] ?? "other";
  const parsed = parseContactInput({ name: chat.listenerName, role, email });
  if (!parsed.ok) return null;
  const saved = await createContact(chat.workspaceId, parsed.contact);
  return saved.ok ? saved.id : contactWith(chat.workspaceId, email);
}

/** Artists who see this listener's address, for the listener's settings. */
export async function artistsWithAddress(
  userId: string,
): Promise<{ chatId: string; name: string | null }[]> {
  const found = await chats(db())
    .where(and(eq(poolChat.listenerUserId, userId), isNotNull(poolChat.emailSharedAt)))
    .orderBy(desc(poolChat.emailSharedAt), poolChat.id);
  return found.map((chat) => ({ chatId: chat.id, name: nameFor("listener", chat) }));
}

export interface TrackWriter {
  chatId: string;
  name: string;
  role: ListenerRole;
  /** The last message about this stay. */
  at: Date;
}

/** More than anybody reads on one page. */
export const WRITERS_SHOWN = 100;

/**
 * Listeners who wrote to the artist from the newest stay of a track, and none
 * who is shut out. Newest first, without words. Questions for a download are
 * in `trackDownloads`.
 */
export async function writersAbout(workspaceId: string, trackId: string): Promise<TrackWriter[]> {
  const newest = db()
    .select({ id: poolEntry.id })
    .from(poolEntry)
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId)))
    .orderBy(desc(poolEntry.startsAt), desc(poolEntry.createdAt))
    .limit(1);
  const at = sql<Date>`max(${poolMessage.createdAt})`.mapWith(poolMessage.createdAt);
  return db()
    .select({
      chatId: poolChat.id,
      name: listenerProfile.publicName,
      role: listenerProfile.role,
      at,
    })
    .from(poolMessage)
    .innerJoin(poolChat, eq(poolChat.id, poolMessage.chatId))
    .innerJoin(listenerProfile, eq(listenerProfile.userId, poolChat.listenerUserId))
    .innerJoin(user, eq(user.id, poolChat.listenerUserId))
    .where(
      and(
        eq(poolChat.workspaceId, workspaceId),
        sql`not ${isShutOut}`,
        inArray(poolMessage.entryId, newest),
        eq(poolMessage.fromArtist, false),
        eq(poolMessage.asksDownload, false),
        isNull(poolMessage.removedAt),
      ),
    )
    .groupBy(poolChat.id, listenerProfile.userId)
    .orderBy(desc(at), poolChat.id)
    .limit(WRITERS_SHOWN);
}

/** Whether there is a chat for somebody who has no listener side: then the inbox is there for them. */
export async function workspaceHasChat(workspaceId: string): Promise<boolean> {
  const [chat] = await db()
    .select({ id: poolChat.id })
    .from(poolChat)
    .where(eq(poolChat.workspaceId, workspaceId))
    .limit(1);
  return chat !== undefined;
}

/** Deletes chats a year after their last message. A block by the artist stays. */
export async function deleteOldChats(): Promise<number> {
  const deleted = await db()
    .delete(poolChat)
    .where(lt(poolChat.lastMessageAt, sql`now() - make_interval(months => ${CHAT_MONTHS})`))
    .returning({ id: poolChat.id });
  return deleted.length;
}
