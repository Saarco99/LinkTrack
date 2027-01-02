"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import type { ReportState } from "@/components/pool/report-form";
import { fieldErrorsOf, readForm } from "@/lib/form";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { findInbox, type InboxOwner } from "@/server/auth/session";
import { messageSchema } from "@/server/domain/pool-message";
import { REPORT_FIELDS, messageReportSchema } from "@/server/domain/pool-reports";
import {
  answerDownload,
  blockChat,
  markChatRead,
  readChat,
  saveAsContact,
  sendMessage,
  shareEmail,
  type ChatReader,
  type ChatView,
  type SendResult,
} from "@/server/services/pool-chats";
import { submitRating } from "@/server/services/listening";
import { sendPoolEmails } from "@/server/services/pool-emails";
import { reportMessage } from "@/server/services/pool-message-reports";
import {
  countNew,
  markNewsRead,
  setInboxEmail,
  type InboxCount,
} from "@/server/services/pool-news";

/*
 * What somebody does in their inbox, and in a chat over a track. The chat
 * calls these by itself and shows the answer, so none of them renders the page
 * again: that would touch the track that plays behind it. Only an answer to a
 * promo does, whose player keeps what it was opened with.
 */

const readerOf = ({ user, workspaceId }: InboxOwner): ChatReader => ({
  userId: user.id,
  workspaceId,
});

async function whoAsks(): Promise<ChatReader | null> {
  const owner = await findInbox();
  return owner && readerOf(owner);
}

/** Far more than anybody presses. Sending and reporting have limits of their own. */
const limiter = processState("pool-inbox-limit", () =>
  createRateLimiter({ limit: 120, windowMs: 60_000 }),
);

/** Null also for somebody who asks far too often: then nothing is read or changed. */
async function whoMayChange(): Promise<ChatReader | null> {
  const owner = await findInbox();
  return owner && limiter.hit(owner.user.id).allowed ? readerOf(owner) : null;
}

/** The error of a query holds its values: words, names and addresses. None of them goes in a log. */
async function quietly<Result>(what: string, work: Promise<Result>): Promise<Result | "failed"> {
  return work.catch((error: unknown) => {
    logger.error(`${what} failed`, { kind: error instanceof Error ? error.name : "" });
    return "failed" as const;
  });
}

const id = z.uuid();

export type SendAnswer =
  | { ok: true; chat: ChatView }
  | {
      ok: false;
      code:
        Extract<SendResult, { ok: false }>["code"] | "empty" | "too_long" | "failed" | "signed_out";
    };

/** The chat after a change; "gone" when it worked and nothing is left of it. Null when it did not work. */
export type ChatChange = ChatView | "gone" | null;

const sendSchema = z.union([
  z.object({ id, chatId: id, entryId: id.nullable(), placeId: id.nullish() }),
  z.object({ id, chatId: z.null(), entryId: id, placeId: z.null().optional() }),
  z.object({ id, chatId: z.null(), entryId: z.null(), placeId: id }),
]);

/** Writes in a chat, or to the artist of a track. */
export async function sendMessageAction(input: {
  /** Made by the page, and the same when it tries again: a message is there once. */
  id: string;
  chatId: string | null;
  /** The track that somebody writes from, in the pool or in a private one. */
  entryId: string | null;
  placeId?: string | null;
  text: string;
}): Promise<SendAnswer> {
  const who = await whoAsks();
  const where = sendSchema.safeParse(input);
  if (!who) return { ok: false, code: "signed_out" };
  if (!where.success) return { ok: false, code: "gone" };
  const text = messageSchema.safeParse(input.text);
  if (!text.success) {
    const tooLong = text.error.issues[0]?.message === "too_long";
    return { ok: false, code: tooLong ? "too_long" : "empty" };
  }
  const sent = await quietly(
    "sending in the pool",
    sendMessage(who, { ...where.data, text: text.data }),
  );
  if (sent === "failed") return { ok: false, code: "failed" };
  if (!sent.ok) return sent;
  const chat = await readChat(who, sent.chatId);
  return chat ? { ok: true, chat } : { ok: false, code: "gone" };
}

/** Everything up to this message was on the screen. Answers what is new now. */
export async function readChatAction(
  chatId: string,
  messageId: string,
): Promise<InboxCount | null> {
  const who = await whoMayChange();
  const input = z.object({ chatId: id, messageId: id }).safeParse({ chatId, messageId });
  if (!who || !input.success) return null;
  await markChatRead(who, input.data);
  return countNew(who);
}

export async function readNewsAction(newestId: string): Promise<InboxCount | null> {
  const who = await whoMayChange();
  const newest = id.safeParse(newestId);
  if (!who || !newest.success) return null;
  await markNewsRead(who.userId, newest.data);
  return countNew(who);
}

const switchSchema = z.object({ chatId: id, on: z.boolean() });

/** A chat that held nothing but a shared address goes with it. */
const chatAfter = async (who: ChatReader, chatId: string): Promise<ChatChange> =>
  (await readChat(who, chatId)) ?? "gone";

/** "Share my email address", and taking it back. */
export async function shareEmailAction(chatId: string, on: boolean): Promise<ChatChange> {
  const who = await whoMayChange();
  const input = switchSchema.safeParse({ chatId, on });
  if (!who || !input.success) return null;
  if (!(await shareEmail({ userId: who.userId, ...input.data }))) return null;
  return chatAfter(who, input.data.chatId);
}

export async function blockChatAction(chatId: string, on: boolean): Promise<ChatChange> {
  const who = await whoMayChange();
  const input = switchSchema.safeParse({ chatId, on });
  if (!who || !input.success) return null;
  if (!(await blockChat(who, input.data))) return null;
  return chatAfter(who, input.data.chatId);
}

/** The artist's "Allow" or "Not now" to a question for a download. */
export async function answerDownloadAction(messageId: string, allow: boolean): Promise<ChatChange> {
  const who = await whoMayChange();
  const input = z.object({ messageId: id, allow: z.boolean() }).safeParse({ messageId, allow });
  if (!who || !input.success) return null;
  const chatId = await answerDownload(who, input.data);
  return chatId === null ? null : readChat(who, chatId);
}

/** "Save as a contact", for an artist whose listener shares their address. */
export async function saveContactAction(chatId: string): Promise<ChatView | null> {
  const who = await whoMayChange();
  const chat = id.safeParse(chatId);
  if (!who || !chat.success) return null;
  const saved = await quietly("saving a listener as a contact", saveAsContact(who, chat.data));
  return saved === null || saved === "failed" ? null : readChat(who, chat.data);
}

/** The emails go out after the answer. */
export async function reportMessageAction(
  messageId: string,
  _previous: ReportState,
  formData: FormData,
): Promise<ReportState> {
  const who = await whoAsks();
  const { values, input } = readForm(formData, REPORT_FIELDS);
  const problem = (code: Extract<ReportState, { status: "error" }>["problem"]): ReportState => ({
    status: "error",
    values,
    fieldErrors: {},
    problem: code,
  });
  const message = id.safeParse(messageId);
  if (!who || !message.success) return problem("gone");
  const parsed = messageReportSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error), problem: null };
  }
  const result = await quietly(
    "reporting a message",
    reportMessage(who, { messageId: message.data, ...parsed.data }),
  );
  if (result === "failed") return problem("failed");
  if (!result.ok) return problem(result.code);
  const { reporter, admins } = result;
  after(async () => {
    await sendPoolEmails([reporter], { kind: "messageReported" });
    await sendPoolEmails(admins, { kind: "newMessageReport" });
  });
  return { status: "sent" };
}

/** The switch for the daily email. Answers how it stands now, and null when that did not work. */
export async function setInboxEmailAction(on: boolean): Promise<boolean | null> {
  const who = await whoMayChange();
  const wanted = z.boolean().safeParse(on);
  if (!who || !wanted.success) return null;
  await setInboxEmail(who.userId, wanted.data);
  return wanted.data;
}

export interface RatingState {
  status: "idle" | "saved" | "error";
  rating: number | null;
}

const ratingSchema = z.object({
  key: z.string().max(100),
  rating: z
    .string()
    .regex(/^[1-5]$/)
    .transform(Number),
  sid: z.string().max(200),
});

/**
 * 1 to 5 for a promo in "Sent to you". Whose promo it is, `submitRating` asks
 * itself, in the one place that knows (ADR-0011).
 */
export async function rateSentPromoAction(
  previous: RatingState,
  formData: FormData,
): Promise<RatingState> {
  const who = await whoMayChange();
  const input = ratingSchema.safeParse({
    key: formData.get("key"),
    rating: formData.get("rating"),
    sid: formData.get("sid"),
  });
  const refused: RatingState = { status: "error", rating: previous.rating };
  if (!who || !input.success) return refused;
  const { rating, sid } = input.data;
  const result = await submitRating({
    token: input.data.key,
    rating,
    signedSessionId: sid,
    headers: await headers(),
  });
  if (!result.ok) return refused;
  refresh();
  return { status: "saved", rating };
}
