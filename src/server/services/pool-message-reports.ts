import "server-only";
import {
  aliasedTable,
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  poolChat,
  poolMessage,
  poolReport,
  user,
  workspaceMember,
  type KeptMessage,
} from "@/server/db/schema";
import { CHAT_MONTHS, KEPT_BEFORE_REPORT, type Side } from "@/server/domain/pool-chat";
import type { ReportInput, ReportReason } from "@/server/domain/pool-reports";
import { recordAdminAudit } from "@/server/repositories/admin-audit";
import type { ChatReader } from "./pool-chats";
import type { Person } from "./pool-emails";
import {
  adminsToTell,
  reportedTooMuch,
  REPORTS_PAGE_SIZE,
  type ReportResult,
} from "./pool-reports";

/*
 * Reports about messages in the pool (ADR-0008 section 4). Either side reports
 * what the other one wrote. An admin reads the message and what came just
 * before it, as they were then, and nothing else of the chat.
 */

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** Holds these accounts, always in the same order, and tells who they are. */
async function lockPeople(
  tx: Transaction,
  userIds: readonly string[],
): Promise<Map<string, Person>> {
  if (userIds.length === 0) return new Map();
  const rows = await tx
    .select({ id: user.id, address: user.email, name: user.name })
    .from(user)
    .where(inArray(user.id, [...userIds]))
    .orderBy(user.id)
    .for("no key update");
  return new Map(rows.map(({ id, ...person }) => [id, person]));
}

/** Reports a message that the reader got. The words are kept as they are now. */
export async function reportMessage(
  who: ChatReader,
  input: { messageId: string } & ReportInput,
): Promise<ReportResult> {
  const { userId, workspaceId } = who;
  /** Only what the other side wrote, in a chat of the reader. */
  const gotIt = and(
    eq(poolMessage.id, input.messageId),
    or(
      and(eq(poolChat.listenerUserId, userId), eq(poolMessage.fromArtist, true)),
      workspaceId === null
        ? undefined
        : and(eq(poolChat.workspaceId, workspaceId), eq(poolMessage.fromArtist, false)),
    ),
    isNull(poolMessage.removedAt),
  );
  const result = await db().transaction(async (tx) => {
    const [found] = await tx
      .select({
        workspaceId: poolChat.workspaceId,
        listenerUserId: poolChat.listenerUserId,
        fromArtist: poolMessage.fromArtist,
      })
      .from(poolMessage)
      .innerJoin(poolChat, eq(poolChat.id, poolMessage.chatId))
      .where(gotIt);
    if (!found) return { ok: false, code: "gone" } as const;
    const writer = found.fromArtist
      ? await ownerOf(tx, found.workspaceId)
      : { userId: found.listenerUserId };
    // Both accounts before the message, as when somebody leaves the pool.
    const people = await lockPeople(
      tx,
      [userId, writer?.userId].filter((id) => id !== undefined),
    );
    const reporter = people.get(userId);
    const [message] = await tx
      .select({
        chatId: poolMessage.chatId,
        body: poolMessage.body,
        createdAt: sql<string>`${poolMessage.createdAt}::text`,
      })
      .from(poolMessage)
      .innerJoin(poolChat, eq(poolChat.id, poolMessage.chatId))
      .where(gotIt)
      .for("share", { of: poolMessage });
    if (!reporter || !message) return { ok: false, code: "gone" } as const;
    if (await reportedTooMuch(tx, userId)) return { ok: false, code: "too_many" } as const;
    const before: KeptMessage[] = await tx
      .select({ fromArtist: poolMessage.fromArtist, body: poolMessage.body })
      .from(poolMessage)
      .where(
        and(
          eq(poolMessage.chatId, message.chatId),
          lt(poolMessage.createdAt, sql`${message.createdAt}::timestamptz`),
          // A question for a download that came without words.
          sql`${poolMessage.body} is distinct from ''`,
        ),
      )
      .orderBy(desc(poolMessage.createdAt), desc(poolMessage.id))
      .limit(KEPT_BEFORE_REPORT);
    const added = await tx
      .insert(poolReport)
      .values({
        workspaceId: found.workspaceId,
        reporterUserId: userId,
        reason: input.reason,
        words: input.words ?? null,
        aboutMessage: true,
        messageId: input.messageId,
        messageFromArtist: found.fromArtist,
        writerUserId: writer?.userId ?? null,
        message: message.body,
        messagesBefore: before.reverse(),
      })
      .onConflictDoNothing()
      .returning({ id: poolReport.id });
    if (added.length === 0) return { ok: false, code: "already" } as const;
    return { ok: true, reporter } as const;
  });
  return result.ok ? { ...result, admins: await adminsToTell() } : result;
}

async function ownerOf(
  tx: Transaction,
  workspaceId: string,
): Promise<{ userId: string } | undefined> {
  const [owner] = await tx
    .select({ userId: workspaceMember.userId })
    .from(workspaceMember)
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.role, "owner")));
  return owner;
}

export interface ReportedMessage {
  id: string;
  reason: ReportReason;
  words: string | null;
  from: Side;
  /** As it was reported; null when the listener has left and took their words along. */
  message: string | null;
  before: { from: Side; text: string | null }[];
  /** It can still be read in the chat. */
  isThere: boolean;
  writer: { userId: string; email: string } | null;
  reporterEmail: string | null;
  decision: "taken_out" | "kept" | null;
  createdAt: Date;
}

const fromSide = (fromArtist: boolean | null): Side => (fromArtist ? "artist" : "listener");

/** Admin side: messages that wait for a decision, longest first, or the decided ones, latest first. */
export async function listReportedMessages(input: {
  waiting: boolean;
  page: number;
}): Promise<{ messages: ReportedMessage[]; hasMore: boolean }> {
  const writer = aliasedTable(user, "writer");
  const reporter = aliasedTable(user, "reporter");
  const rows = await db()
    .select({
      id: poolReport.id,
      reason: poolReport.reason,
      words: poolReport.words,
      fromArtist: poolReport.messageFromArtist,
      message: poolReport.message,
      before: poolReport.messagesBefore,
      isThere: sql<boolean>`${poolMessage.body} is not null`,
      writer: { userId: writer.id, email: writer.email },
      reporterEmail: reporter.email,
      decision: poolReport.decision,
      createdAt: poolReport.createdAt,
    })
    .from(poolReport)
    .leftJoin(poolMessage, eq(poolMessage.id, poolReport.messageId))
    .leftJoin(writer, eq(writer.id, poolReport.writerUserId))
    .leftJoin(reporter, eq(reporter.id, poolReport.reporterUserId))
    .where(
      and(
        poolReport.aboutMessage,
        input.waiting ? isNull(poolReport.decidedAt) : isNotNull(poolReport.decidedAt),
      ),
    )
    .orderBy(input.waiting ? asc(poolReport.createdAt) : desc(poolReport.decidedAt), poolReport.id)
    .limit(REPORTS_PAGE_SIZE + 1)
    .offset((input.page - 1) * REPORTS_PAGE_SIZE);
  return {
    hasMore: rows.length > REPORTS_PAGE_SIZE,
    messages: rows.slice(0, REPORTS_PAGE_SIZE).map(({ fromArtist, before, ...row }) => ({
      ...row,
      from: fromSide(fromArtist),
      before: (before ?? []).map(({ fromArtist: artist, body }) => ({
        from: fromSide(artist),
        text: body,
      })),
    })),
  };
}

export interface MessageDecision {
  /** Null when they have left, or the message stays. */
  writer: Person | null;
  reporter: Person | null;
}

/** Deletes a reported message, or leaves it. Null when somebody decided before. */
export async function decideAboutMessage(input: {
  reportId: string;
  adminUserId: string;
  /** Null: the message stays. */
  deleteBecause: string | null;
}): Promise<MessageDecision | null> {
  const { reportId, adminUserId, deleteBecause } = input;
  return db().transaction(async (tx) => {
    const [about] = await tx
      .select({ writer: poolReport.writerUserId, reporter: poolReport.reporterUserId })
      .from(poolReport)
      .where(eq(poolReport.id, reportId));
    // Waits for either of them leaving the pool right now, before any other row.
    const people = await lockPeople(
      tx,
      [about?.writer, about?.reporter].filter((id) => id != null),
    );
    const [report] = await tx
      .update(poolReport)
      .set({ decision: deleteBecause === null ? "kept" : "taken_out", decidedAt: sql`now()` })
      .where(
        and(eq(poolReport.id, reportId), poolReport.aboutMessage, isNull(poolReport.decidedAt)),
      )
      .returning({
        messageId: poolReport.messageId,
        writer: poolReport.writerUserId,
        reporter: poolReport.reporterUserId,
      });
    if (!report) return null;
    if (deleteBecause !== null && report.messageId !== null) {
      await tx
        .update(poolMessage)
        .set({ body: null, removedAt: sql`now()` })
        .where(and(eq(poolMessage.id, report.messageId), isNull(poolMessage.removedAt)));
    }
    await recordAdminAudit(
      {
        actorUserId: adminUserId,
        action: deleteBecause === null ? "pool_message_kept" : "pool_message_deleted",
        targetType: "user",
        ...(report.writer === null ? {} : { targetId: report.writer }),
        ...(deleteBecause === null ? {} : { note: deleteBecause }),
      },
      tx,
    );
    const person = (userId: string | null) =>
      userId === null ? null : (people.get(userId) ?? null);
    return {
      writer: deleteBecause === null ? null : person(report.writer),
      reporter: person(report.reporter),
    };
  });
}

/** The words of a decided report stay as long as those of a chat, for questions about the decision. */
export async function clearOldReportedWords(): Promise<void> {
  await db()
    .update(poolReport)
    .set({ message: null, messagesBefore: null })
    .where(
      and(
        poolReport.aboutMessage,
        lt(poolReport.decidedAt, sql`now() - make_interval(months => ${CHAT_MONTHS})`),
        or(isNotNull(poolReport.message), isNotNull(poolReport.messagesBefore)),
      ),
    );
}
