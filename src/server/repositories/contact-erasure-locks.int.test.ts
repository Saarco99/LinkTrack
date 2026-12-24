import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createChannelAccount, createWorkspace } from "@tests/integration/fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  createUser,
  newIdentifiers,
} from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import {
  campaignRecipient,
  channelAccount,
  contact,
  listenLinkToken,
  message,
  type DeliveryChannel,
} from "@/server/db/schema";
import type { MessageState } from "@/server/domain/message-state";
import { mergeContacts } from "@/server/services/contact-merge";
import { markAssistedSent } from "./assisted-queue";
import { removeRecipient } from "./campaigns";
import { eraseContact } from "./contacts";
import type { Executor } from "./messages";
import { recordAttempt } from "./sending";

/*
 * Erasing a contact while something else works on one of their messages. Both
 * run for real, each in its own transaction. A third one holds a row that the
 * first in line needs, so that both are part way through when it lets go.
 * Fictional data only (CLAUDE.md §9).
 */

async function setup(state: MessageState, channel: DeliveryChannel = "email") {
  const workspaceId = await createWorkspace();
  const userId = await createUser();
  const accountId = await createChannelAccount(workspaceId, "fixture");
  const contactId = await createContactWith(workspaceId, newIdentifiers());
  const { recipientId } = await createDeliveredRecipient(workspaceId, contactId, { channel });
  const [row] = await db()
    .update(message)
    .set({ state, sentAt: null, channelAccountId: channel === "email" ? accountId : null })
    .where(eq(message.campaignRecipientId, recipientId))
    .returning({ id: message.id });
  if (!row) throw new Error("no message");
  // The link went out with this message; on SoundCloud, the artist copied it.
  await db()
    .update(listenLinkToken)
    .set({ messageId: row.id })
    .where(eq(listenLinkToken.workspaceId, workspaceId));
  return { workspaceId, userId, accountId, contactId, recipientId, messageId: row.id };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** Waits until this many connections to the test database wait for a lock. */
async function untilWaiting(count: number) {
  await expect
    .poll(async () => {
      const { rows } = await db().execute(
        sql`select 1 from pg_stat_activity
            where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0`,
      );
      return rows.length;
    })
    .toBe(count);
}

/** Starts both while `hold` keeps its row, the first one waiting before the second starts. */
async function overlap<A, B>(
  hold: (tx: Executor) => Promise<unknown>,
  first: () => Promise<A>,
  second: () => Promise<B>,
): Promise<[A, B]> {
  let both: Promise<[PromiseSettledResult<A>, PromiseSettledResult<B>]> | undefined;
  await db().transaction(async (tx) => {
    await hold(tx);
    const started = first();
    // Handled at once, so a failure is reported by the test, not as unhandled.
    const settled = Promise.allSettled([started]);
    await untilWaiting(1);
    const next = Promise.allSettled([second()]);
    await untilWaiting(2);
    both = Promise.all([settled.then(([a]) => a), next.then(([b]) => b)]);
  });
  if (!both) throw new Error("nothing started");
  const [a, b] = await both;
  if (a.status === "rejected") throw a.reason;
  if (b.status === "rejected") throw b.reason;
  return [a.value, b.value];
}

const holdContact = (at: Setup) => (tx: Executor) =>
  tx.select({ id: contact.id }).from(contact).where(eq(contact.id, at.contactId)).for("update");

const erase = (at: Setup) => () => eraseContact(at.workspaceId, at.contactId, at.userId);

const deliver = (at: Setup) => () =>
  recordAttempt(at.workspaceId, at.accountId, at.messageId, {
    event: "deliver",
    providerMessageId: `<${randomUUID()}@example.com>`,
  });

async function expectErased(at: Setup) {
  expect(await db().$count(contact, eq(contact.id, at.contactId))).toBe(0);
  expect(
    await db().$count(message, and(eq(message.id, at.messageId), sql`${message.body} is not null`)),
  ).toBe(0);
}

const stateOf = async (messageId: string) =>
  (await db().select({ state: message.state }).from(message).where(eq(message.id, messageId)))[0]
    ?.state;

describe("erasing a contact at the same moment as", () => {
  it("recording a delivery that began first", async () => {
    const at = await setup("sending");
    await overlap(
      // The delivery has the message and still needs the account.
      (tx) =>
        tx
          .select({ id: channelAccount.id })
          .from(channelAccount)
          .where(eq(channelAccount.id, at.accountId))
          .for("update"),
      deliver(at),
      erase(at),
    );
    await expectErased(at);
    expect(await stateOf(at.messageId)).toBe("sent");
  });

  it("recording a delivery that began second", async () => {
    const at = await setup("sending");
    await overlap(holdContact(at), erase(at), deliver(at));
    await expectErased(at);
    expect(await stateOf(at.messageId)).toBe("sent");
  });

  it("marking a send-by-hand message as sent", async () => {
    const at = await setup("awaiting_manual", "soundcloud");
    const [erased, marked] = await overlap(holdContact(at), erase(at), () =>
      markAssistedSent(at.workspaceId, at.messageId, at.userId),
    );
    await expectErased(at);
    expect(erased).toBe(true);
    // Whoever is first wins: a message to nobody is not marked as sent.
    expect(marked).toEqual({ ok: false, error: "contact_erased" });
  });

  it.each(["erasing", "removing"] as const)(
    "removing them from a campaign, with %s first",
    async (order) => {
      const at = await setup("draft");
      const remove = () => removeRecipient(at.workspaceId, at.recipientId);
      const [a, b] = order === "erasing" ? [erase(at), remove] : [remove, erase(at)];
      const done = await overlap(
        (tx) =>
          tx
            .select({ id: campaignRecipient.id })
            .from(campaignRecipient)
            .where(eq(campaignRecipient.id, at.recipientId))
            .for("key share"),
        a,
        b,
      );
      expect(done).toEqual([true, true]);
      await expectErased(at);
      expect(await db().$count(campaignRecipient, eq(campaignRecipient.id, at.recipientId))).toBe(
        0,
      );
    },
  );

  it("a merge that brings them another campaign", async () => {
    const at = await setup("sent");
    const otherId = await createContactWith(at.workspaceId, newIdentifiers());
    const other = await createDeliveredRecipient(at.workspaceId, otherId);
    const [merged, erased] = await overlap(
      holdContact(at),
      () => mergeContacts(at.workspaceId, at.contactId, otherId, at.userId),
      erase(at),
    );
    expect(merged).toMatchObject({ ok: true, movedRecipients: 1 });
    expect(erased).toBe(true);
    await expectErased(at);
    const [moved] = await db()
      .select({ contactId: campaignRecipient.contactId, body: message.body })
      .from(campaignRecipient)
      .innerJoin(message, eq(message.campaignRecipientId, campaignRecipient.id))
      .where(eq(campaignRecipient.id, other.recipientId));
    expect(moved).toEqual({ contactId: null, body: null });
  });
});
