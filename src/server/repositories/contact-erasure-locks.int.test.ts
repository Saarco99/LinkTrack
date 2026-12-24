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
import { encrypt } from "@/server/crypto/encryption";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  catalogLink,
  channelAccount,
  contact,
  erasedAddress,
  listenLink,
  listenLinkToken,
  message,
  suppression,
  type DeliveryChannel,
} from "@/server/db/schema";
import type { MessageState } from "@/server/domain/message-state";
import { newCatalogLink } from "@/server/services/catalog";
import { mergeContacts } from "@/server/services/contact-merge";
import { optOutByCatalogToken } from "@/server/services/opt-out";
import { findNotContactable } from "@/server/services/suppression";
import { markAssistedSent } from "./assisted-queue";
import {
  removeRecipient,
  resetMessageText,
  saveCampaignTemplate,
  saveMessageText,
} from "./campaigns";
import { eraseContact } from "./contacts";
import { recordBeacon } from "./listen-activity";
import type { Executor } from "./messages";
import { claimNextEmail, recordAttempt } from "./sending";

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
  const identifiers = newIdentifiers();
  const contactId = await createContactWith(workspaceId, identifiers);
  const { recipientId } = await createDeliveredRecipient(workspaceId, contactId, {
    channel,
    toAddress: identifiers[channel],
  });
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

async function giveCatalogLink(at: Setup): Promise<string> {
  const { token, hash } = generateListenToken();
  await db()
    .insert(catalogLink)
    .values({
      workspaceId: at.workspaceId,
      contactId: at.contactId,
      tokenHash: hash,
      tokenEncrypted: encrypt("catalog-token", token),
    });
  return token;
}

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

it("an opt-out on the catalog page follows a contact who is being merged", async () => {
  const at = await setup("sent");
  const token = await giveCatalogLink(at);
  const keepId = await createContactWith(at.workspaceId, newIdentifiers());
  await overlap(
    holdContact(at),
    () => mergeContacts(at.workspaceId, keepId, at.contactId, at.userId),
    () => optOutByCatalogToken(token),
  );
  expect((await findNotContactable(at.workspaceId, [keepId])).get(keepId)).toBe("opted_out");
});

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

  it("the first open of their link, which drops the follow-up draft", async () => {
    const at = await setup("sent");
    await db().insert(message).values({
      workspaceId: at.workspaceId,
      campaignRecipientId: at.recipientId,
      kind: "follow_up",
      body: "Hi again Avery",
    });
    const [link] = await db()
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(eq(listenLink.campaignRecipientId, at.recipientId));
    if (!link) throw new Error("no link");
    const now = new Date();
    const [, opened] = await overlap(holdContact(at), erase(at), () =>
      recordBeacon(at.workspaceId, link.id, {
        claim: { sessionId: randomUUID(), issuedAt: now },
        beacon: { visible: true, events: ["page_view"], listenedMs: 0 },
        uaClass: "desktop",
        ipHash: null,
        now,
      }),
    );
    expect(opened).toMatchObject({ accepted: true });
    await expectErased(at);
    // The code refers to the link that the open had locked.
    expect(await db().$count(erasedAddress, eq(erasedAddress.listenLinkId, link.id))).toBe(1);
  });

  it("their opt-out on the catalog page", async () => {
    const at = await setup("sent");
    const token = await giveCatalogLink(at);
    // The opt-out has found the link and waits for the contact, which goes away.
    await overlap(holdContact(at), erase(at), () => optOutByCatalogToken(token));
    await expectErased(at);
    expect(await db().$count(suppression, eq(suppression.workspaceId, at.workspaceId))).toBe(1);
  });

  it.each(["erasing", "replacing"] as const)(
    "replacing their catalog link, with %s first",
    async (order) => {
      const at = await setup("sent");
      const token = await giveCatalogLink(at);
      const replace = () => newCatalogLink(at.workspaceId, at.contactId);
      const [a, b] = order === "erasing" ? [erase(at), replace] : [replace, erase(at)];
      await overlap<unknown, unknown>(holdContact(at), a, b);
      await expectErased(at);
      await optOutByCatalogToken(token);
      expect(await db().$count(suppression, eq(suppression.workspaceId, at.workspaceId))).toBe(1);
    },
  );

  it("a merge that brings them a message being delivered", async () => {
    const at = await setup("sent");
    const otherId = await createContactWith(at.workspaceId, newIdentifiers());
    const { recipientId } = await createDeliveredRecipient(at.workspaceId, otherId);
    const [moving] = await db()
      .update(message)
      .set({ state: "sending", sentAt: null, channelAccountId: at.accountId })
      .where(eq(message.campaignRecipientId, recipientId))
      .returning({ id: message.id });
    if (!moving) throw new Error("no message");

    const all: Promise<unknown>[] = [];
    const start = (step: Promise<unknown>) => {
      // Reported through `all` below, never as unhandled.
      step.catch(() => undefined);
      all.push(step);
      return step;
    };
    await db().transaction(async (accountHeld) => {
      await accountHeld
        .select({ id: channelAccount.id })
        .from(channelAccount)
        .where(eq(channelAccount.id, at.accountId))
        .for("update");
      let merged: Promise<unknown> | undefined;
      await db().transaction(async (contactHeld) => {
        await holdContact(at)(contactHeld);
        merged = start(mergeContacts(at.workspaceId, at.contactId, otherId, at.userId));
        await untilWaiting(1);
        // Has locked the messages it knows of, and waits for the contact.
        start(erase(at)());
        await untilWaiting(2);
        // Has the other contact's message, and still needs the account.
        start(deliver({ ...at, messageId: moving.id })());
        await untilWaiting(3);
      });
      expect(await merged).toMatchObject({ ok: true, movedRecipients: 1 });
      // The erasure found that message and waits for it, with the contact let go.
      await untilWaiting(2);
    });
    await Promise.all(all);
    await expectErased(at);
    await expectErased({ ...at, messageId: moving.id });
    expect(await stateOf(moving.id)).toBe("sent");
  });

  it("giving up on two sends that never finished", async () => {
    const at = await setup("sending");
    const { recipientId } = await createDeliveredRecipient(at.workspaceId, at.contactId);
    // Written in the opposite order of their ids, as a plain read returns them.
    const [low, high] = [randomUUID(), randomUUID()].sort() as [string, string];
    const longAgo = new Date(Date.now() - 24 * 60 * 60_000);
    for (const [id, recipient] of [
      [high, at.recipientId],
      [low, recipientId],
    ] as const) {
      await db().delete(message).where(eq(message.campaignRecipientId, recipient));
      await db().insert(message).values({
        id,
        workspaceId: at.workspaceId,
        campaignRecipientId: recipient,
        channelAccountId: at.accountId,
        state: "sending",
        body: "Hi Avery",
        updatedAt: longAgo,
      });
    }
    await overlap(
      (tx) => tx.select({ id: message.id }).from(message).where(eq(message.id, low)).for("update"),
      erase(at),
      () => claimNextEmail(at.workspaceId, at.accountId),
    );
    await expectErased({ ...at, messageId: low });
    expect([await stateOf(low), await stateOf(high)]).toEqual(["failed", "failed"]);
  });

  describe("writing a draft", () => {
    const text = { subject: "New track", body: "Hello {{first_name}}\n{{listen_link}}" };
    const steps = {
      "the campaign's text": (at: Setup, campaignId: string) =>
        saveCampaignTemplate(at.workspaceId, campaignId, text),
      "their own text": (at: Setup) => saveMessageText(at.workspaceId, at.messageId, text),
      "the campaign's text again": (at: Setup) => resetMessageText(at.workspaceId, at.messageId),
    };

    it.each(Object.keys(steps) as (keyof typeof steps)[])(
      "with %s never puts their name back",
      async (step) => {
        const at = await setup("draft");
        await db()
          .update(message)
          .set({ subject: null, body: null })
          .where(eq(message.id, at.messageId));
        const [row] = await db()
          .select({ campaignId: campaignRecipient.campaignId })
          .from(campaignRecipient)
          .where(eq(campaignRecipient.id, at.recipientId));
        const campaignId = row?.campaignId ?? "";
        await db()
          .update(campaign)
          .set({ subjectTemplate: text.subject, bodyTemplate: text.body })
          .where(eq(campaign.id, campaignId));

        const [, saved] = await overlap(holdContact(at), erase(at), (): Promise<unknown> =>
          steps[step](at, campaignId),
        );
        await expectErased(at);
        expect(saved).toEqual(
          {
            "the campaign's text": {
              ok: true,
              rendered: 0,
              personal: 0,
              unrendered: 0,
              missing: [],
            },
            "their own text": { ok: false, error: "not_found" },
            "the campaign's text again": false,
          }[step],
        );
      },
    );
  });
});
