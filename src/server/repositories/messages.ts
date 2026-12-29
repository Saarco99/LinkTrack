import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { inGroups } from "@/server/db/groups";
import { campaignRecipient, message, messageTransition } from "@/server/db/schema";
import {
  transition,
  type MessageEvent,
  type MessageState,
  type TransitionActor,
  type TransitionRecord,
  type TransitionRejection,
} from "@/server/domain/message-state";

/** The database, or a transaction of it. */
export type Executor = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export type MessageTransitionResult =
  | { ok: true; from: MessageState; to: MessageState }
  | { ok: false; reason: TransitionRejection | "not_found" | "state_changed" };

// The bounce belongs to the attempt that bounced, not to a new one. The
// contact's flag stays until the artist changes the address.
const NO_BOUNCE = { bouncedAt: null, bounceReason: null, bounceStatus: null } as const;

/** Columns a transition sets on top of the state, so the row explains itself. */
function stampsFor(to: MessageState, actorUserId: string | null, now: Date) {
  switch (to) {
    case "approved":
      return { approvedAt: now, approvedBy: actorUserId };
    case "queued":
    case "awaiting_manual":
      return { queuedAt: now };
    case "sent":
      // A message sent again after a bounce, or found in the Sent folder.
      return { sentAt: now, ...NO_BOUNCE };
    case "failed":
      return { failedAt: now };
    case "draft":
      // Reopened: the old approval no longer covers the text it will carry,
      // and the next approval picks the delivery time again.
      return { approvedAt: null, approvedBy: null, queuedAt: null, sendAfter: null, ...NO_BOUNCE };
    default:
      return {};
  }
}

/**
 * Applies one state change (ADR-0003 §4): the domain rule decides, the update
 * is a compare-and-set on the state that was read, and the transition is
 * logged in the same transaction. Callers that need more columns changed
 * atomically pass them in `set`.
 */
export async function applyMessageTransition(
  executor: Executor,
  input: {
    workspaceId: string;
    messageId: string;
    event: MessageEvent;
    actor: TransitionActor;
    actorUserId?: string | null;
    /** A detail code for the log, never copy or personal data. */
    reason?: string;
    set?: Partial<typeof message.$inferInsert>;
    now?: Date;
  },
): Promise<MessageTransitionResult> {
  const [current] = await executor
    .select({ state: message.state, channel: campaignRecipient.channel })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .where(and(eq(message.workspaceId, input.workspaceId), eq(message.id, input.messageId)));
  if (!current) return { ok: false, reason: "not_found" };

  const decision = transition({
    from: current.state,
    event: input.event,
    channel: current.channel,
    actor: input.actor,
    reason: input.reason,
  });
  if (!decision.ok) return { ok: false, reason: decision.reason };

  const now = input.now ?? new Date();
  const actorUserId = input.actorUserId ?? null;
  const updated = await executor
    .update(message)
    .set({
      ...input.set,
      ...stampsFor(decision.to, actorUserId, now),
      state: decision.to,
      updatedAt: now,
    })
    .where(
      and(
        eq(message.workspaceId, input.workspaceId),
        eq(message.id, input.messageId),
        eq(message.state, current.state),
      ),
    )
    .returning({ id: message.id });
  if (updated.length === 0) return { ok: false, reason: "state_changed" };

  await executor.insert(messageTransition).values({
    workspaceId: input.workspaceId,
    messageId: input.messageId,
    fromState: decision.record.fromState,
    toState: decision.record.toState,
    actorKind: decision.record.actorKind,
    actorUserId,
    reason: decision.record.reason,
    createdAt: now,
  });
  return { ok: true, from: current.state, to: decision.to };
}

/**
 * `applyMessageTransition` for many messages at once: the same rule decides
 * for each, and each one that moves is logged. They are locked in the order an
 * erasure locks them, whatever order they come in. Returns the ids that
 * moved; the rule refused the others, or they are not in this workspace.
 */
export async function applyMessageTransitions(
  tx: Executor,
  input: {
    workspaceId: string;
    messageIds: readonly string[];
    event: MessageEvent;
    actor: TransitionActor;
    actorUserId?: string | null;
    set?: Partial<typeof message.$inferInsert>;
    now?: Date;
  },
): Promise<Set<string>> {
  const { workspaceId, event, actor } = input;
  const now = input.now ?? new Date();
  const actorUserId = input.actorUserId ?? null;
  const moved = new Set<string>();
  // Sorted before they are split, so that the groups follow that order too.
  for (const group of inGroups([...new Set(input.messageIds)].sort())) {
    const current = await tx
      .select({ id: message.id, state: message.state, channel: campaignRecipient.channel })
      .from(message)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .where(and(eq(message.workspaceId, workspaceId), inArray(message.id, group)))
      .orderBy(asc(message.id))
      .for("update", { of: message });

    const steps = new Map<
      string,
      { from: MessageState; record: TransitionRecord; ids: string[] }
    >();
    for (const { id, state, channel } of current) {
      const decision = transition({ from: state, event, channel, actor });
      if (!decision.ok) continue;
      const key = `${state}:${decision.to}`;
      const step = steps.get(key) ?? { from: state, record: decision.record, ids: [] };
      step.ids.push(id);
      steps.set(key, step);
    }

    for (const { from, record, ids } of steps.values()) {
      const updated = await tx
        .update(message)
        .set({
          ...input.set,
          ...stampsFor(record.toState, actorUserId, now),
          state: record.toState,
          updatedAt: now,
        })
        .where(
          and(
            eq(message.workspaceId, workspaceId),
            inArray(message.id, ids),
            eq(message.state, from),
          ),
        )
        .returning({ id: message.id });
      if (updated.length === 0) continue;
      await tx.insert(messageTransition).values(
        updated.map(({ id }) => ({
          workspaceId,
          messageId: id,
          fromState: record.fromState,
          toState: record.toState,
          actorKind: record.actorKind,
          actorUserId,
          reason: record.reason,
          createdAt: now,
        })),
      );
      for (const { id } of updated) moved.add(id);
    }
  }
  return moved;
}
