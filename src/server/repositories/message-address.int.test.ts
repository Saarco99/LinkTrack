import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  createChannelAccount,
  createPlayableTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { contact, message, messageTransition, user } from "@/server/db/schema";
import type { SendOutcome } from "@/server/channels/types";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { ADDRESS_CHANGED } from "@/server/domain/message-state";
import { mergeContacts } from "@/server/services/contact-merge";
import { sendNextEmail, type SendingDeps } from "@/server/services/sending";
import { recordBounce, saveDetectedBounce } from "./bounces";
import {
  addRecipients,
  approveMessages,
  createCampaign,
  listCampaignRecipients,
  reopenMessage,
  saveCampaignTemplate,
} from "./campaigns";
import { addressesReached, createContact, updateContact } from "./contacts";
import { createDueFollowUpDrafts } from "./follow-ups";

// Fictional people and example.com addresses only (CLAUDE.md §9). A fake
// adapter stands in for the mail server; nothing is delivered.

const DAY_MS = 24 * 60 * 60 * 1000;

const input = (name: string, email: string) => {
  const parsed = parseContactInput({
    name,
    email,
    // Without an email a contact still needs one way to reach them.
    soundcloudUrl: "https://soundcloud.com/mara-example",
  });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.contact;
};

async function setup() {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  const trackId = await createPlayableTrack(workspaceId);
  const accountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
  );
  const newCampaign = async (contactIds: string[]) => {
    const created = await createCampaign(
      workspaceId,
      {
        name: "Night Drive promo",
        trackId,
        channelAccountId: accountId,
        linkExpiryDays: 30,
        allowDownload: false,
      },
      owner.id,
    );
    if (!created.ok) throw new Error(created.field);
    await addRecipients(workspaceId, created.id, contactIds, owner.id);
    await saveCampaignTemplate(workspaceId, created.id, {
      subject: "{{track}}",
      body: "Hi {{first_name}},\n{{listen_link}}",
    });
    return created.id;
  };
  const addContact = async (name: string, email: string) => {
    const parsed = parseContactInput({ name, email });
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const saved = await createContact(workspaceId, parsed.contact);
    if (!saved.ok) throw new Error(saved.error);
    return saved.id;
  };
  const wrong = `mra-${randomUUID()}@example.com`;
  const right = `mara-${randomUUID()}@example.com`;
  const contactId = await addContact("Mara Example", wrong);
  const campaignId = await newCampaign([contactId]);
  const recipient = async () => {
    const [row] = await listCampaignRecipients(workspaceId, campaignId);
    if (!row) throw new Error("no recipient");
    return row;
  };
  const approve = () => approveMessages(workspaceId, campaignId, null, owner.id);
  const correct = (email = right) =>
    updateContact(workspaceId, contactId, input("Mara Example", email), owner.id);
  /** Sends the next email with a mail server that answers `result`; returns where it went. */
  const send = async (now = new Date(), result?: SendOutcome) => {
    const sentTo: string[] = [];
    const deps: SendingDeps = {
      now: () => now,
      random: () => 0,
      appUrl: "https://linktrack.example.com",
      adapterFor: () => ({
        channel: "email",
        mode: "automatic",
        send: async (outgoing) => {
          sentTo.push(outgoing.to.address);
          return (
            result ?? { kind: "sent", providerMessageId: `<${outgoing.messageId}@example.com>` }
          );
        },
      }),
    };
    await sendNextEmail(workspaceId, accountId, deps);
    return sentTo;
  };
  return {
    workspaceId,
    userId: owner.id,
    contactId,
    campaignId,
    wrong,
    right,
    addContact,
    newCampaign,
    recipient,
    approve,
    correct,
    send,
  };
}

const transitionsOf = (messageId: string) =>
  db()
    .select({
      from: messageTransition.fromState,
      to: messageTransition.toState,
      actor: messageTransition.actorKind,
      reason: messageTransition.reason,
    })
    .from(messageTransition)
    .where(eq(messageTransition.messageId, messageId))
    .orderBy(asc(messageTransition.createdAt), asc(messageTransition.id));

describe("correcting a contact's email address", () => {
  it("moves a draft to the new address, and the email arrives there", async () => {
    const { right, recipient, correct, approve, send } = await setup();
    expect(await correct()).toMatchObject({ ok: true, heldEmails: 0 });
    expect(await recipient()).toMatchObject({ state: "draft", toAddress: right, errorCode: null });
    expect(await approve()).toEqual({ approved: 1 });
    expect(await send()).toEqual([right]);
  });

  it("asks for a new approval of an email that waits to be sent", async () => {
    const { right, userId, recipient, correct, approve, send } = await setup();
    await approve();
    expect(await correct()).toMatchObject({ ok: true, heldEmails: 1 });
    const held = await recipient();
    expect(held).toMatchObject({ state: "draft", toAddress: right, errorCode: ADDRESS_CHANGED });
    expect(held.approvedAt).toBeNull();
    expect((await transitionsOf(held.messageId)).at(-1)).toEqual({
      from: "queued",
      to: "draft",
      actor: "user",
      reason: ADDRESS_CHANGED,
    });
    const [logged] = await db()
      .select({ by: messageTransition.actorUserId })
      .from(messageTransition)
      .where(
        and(
          eq(messageTransition.messageId, held.messageId),
          eq(messageTransition.reason, ADDRESS_CHANGED),
        ),
      );
    expect(logged?.by).toBe(userId);

    // Nothing leaves without the approval, and the reason goes with it.
    expect(await send()).toEqual([]);
    expect(await approve()).toEqual({ approved: 1 });
    expect((await recipient()).errorCode).toBeNull();
    expect(await send()).toEqual([right]);
  });

  it("keeps the approval when only capital letters change", async () => {
    const { wrong, recipient, correct, approve, send } = await setup();
    await approve();
    const shouted = wrong.toUpperCase();
    expect(await correct(shouted)).toMatchObject({ ok: true, heldEmails: 0 });
    expect(await recipient()).toMatchObject({ state: "queued", toAddress: shouted });
    expect(await send()).toEqual([shouted]);
  });

  it("leaves a sent email as it was, and other people's drafts alone", async () => {
    const { workspaceId, wrong, recipient, correct, approve, send, addContact, newCampaign } =
      await setup();
    const theoEmail = `theo-${randomUUID()}@example.com`;
    const other = await newCampaign([await addContact("Theo Example", theoEmail)]);
    await approve();
    expect(await send()).toEqual([wrong]);
    expect(await correct()).toMatchObject({ ok: true, heldEmails: 0 });
    expect(await recipient()).toMatchObject({ state: "sent", toAddress: wrong });
    expect(await listCampaignRecipients(workspaceId, other)).toMatchObject([
      { state: "draft", toAddress: theoEmail },
    ]);
  });

  it("leaves a draft without an address when the contact has none any more", async () => {
    const { recipient, correct, approve } = await setup();
    expect(await correct("")).toMatchObject({ ok: true });
    expect(await recipient()).toMatchObject({ state: "draft", toAddress: null });
    expect(await approve()).toEqual({ approved: 0 });
  });

  it("writes to the corrected address after a bounce, not to the one that does not exist", async () => {
    const {
      workspaceId,
      contactId,
      right,
      newCampaign,
      recipient,
      correct,
      approve,
      send,
      userId,
    } = await setup();
    const next = await newCampaign([contactId]);
    await approve();
    await send();
    await saveDetectedBounce(workspaceId, {
      messageId: (await recipient()).messageId,
      bounce: { reason: "address_unknown", status: "5.1.1" },
      bouncedAt: new Date(),
    });
    expect(await approveMessages(workspaceId, next, null, userId)).toEqual({ approved: 0 });
    await correct();
    expect(await approveMessages(workspaceId, next, null, userId)).toEqual({ approved: 1 });
    expect(await send(new Date(Date.now() + DAY_MS))).toEqual([right]);
  });

  it("holds an email back when its address is not the contact's any more", async () => {
    const { contactId, right, recipient, approve, send } = await setup();
    await approve();
    // As a message written before drafts followed the contact.
    await db()
      .update(contact)
      .set({ email: right, emailNormalized: right })
      .where(eq(contact.id, contactId));
    expect(await send()).toEqual([]);
    const held = await recipient();
    expect(held).toMatchObject({ state: "draft", toAddress: right, errorCode: ADDRESS_CHANGED });
    expect((await transitionsOf(held.messageId)).at(-1)).toMatchObject({
      actor: "worker",
      reason: ADDRESS_CHANGED,
    });
    await approve();
    expect(await send()).toEqual([right]);
  });

  it("tries a failed email again at the corrected address", async () => {
    const { workspaceId, right, userId, recipient, correct, approve, send } = await setup();
    await approve();
    await send(new Date(), {
      kind: "rejected",
      code: "recipient_refused",
      bounce: { reason: "address_unknown", status: "5.1.1" },
    });
    const failed = await recipient();
    expect(failed.state).toBe("failed");
    await correct();
    expect(await reopenMessage(workspaceId, failed.messageId, userId)).toBe(true);
    expect(await recipient()).toMatchObject({ state: "draft", toAddress: right });
  });

  it("remembers an address that an uncertain try may have reached", async () => {
    const { workspaceId, contactId, wrong, right, userId, recipient, correct, approve, send } =
      await setup();
    await approve();
    await send(new Date(), { kind: "unknown", code: "timeout" });
    const failed = await recipient();
    expect(failed).toMatchObject({ state: "failed", errorCode: "delivery_unknown" });
    await correct();
    await reopenMessage(workspaceId, failed.messageId, userId);
    const reached = await db().transaction((tx) => addressesReached(tx, workspaceId, contactId));
    expect(reached.map((address) => address.value).sort()).toEqual([wrong, right].sort());
  });

  it("can be saved in the moment a bounce report comes in", async () => {
    const { workspaceId, contactId, right, recipient, correct, approve, send } = await setup();
    await approve();
    await send(new Date(Date.now() - 8 * DAY_MS));
    const first = await recipient();
    await createDueFollowUpDrafts(workspaceId, {
      bodyTemplate: "Hi {{first_name}}, a short nudge.\n{{listen_link}}",
      subjectPrefix: "Re: ",
      now: new Date(),
    });

    const waitingForALock = async () => {
      const { rows } = await db().execute(
        sql`select 1 from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
      );
      return rows.length;
    };
    let saving: ReturnType<typeof correct> | undefined;
    await db().transaction(async (tx) => {
      // The report holds the first email and the contact; the follow-up comes next.
      await tx.select().from(message).where(eq(message.id, first.messageId)).for("update");
      await tx.select().from(contact).where(eq(contact.id, contactId)).for("update");
      saving = correct();
      await vi.waitFor(async () => expect(await waitingForALock()).toBeGreaterThan(0));
      await recordBounce(
        tx,
        workspaceId,
        first.messageId,
        { reason: "address_unknown", status: "5.1.1" },
        new Date(),
      );
    });
    expect(await saving).toMatchObject({ ok: true });
    const [saved] = await db()
      .select({ email: contact.email, bouncedAt: contact.emailBouncedAt })
      .from(contact)
      .where(eq(contact.id, contactId));
    expect(saved).toEqual({ email: right, bouncedAt: null });
  });

  it("drafts a follow-up to the corrected address", async () => {
    const { workspaceId, campaignId, right, correct, approve, send } = await setup();
    const sentAt = new Date(Date.now() - 8 * DAY_MS);
    await approve();
    await send(sentAt);
    await correct();
    expect(
      await createDueFollowUpDrafts(workspaceId, {
        bodyTemplate: "Hi {{first_name}}, a short nudge.\n{{listen_link}}",
        subjectPrefix: "Re: ",
        now: new Date(),
      }),
    ).toMatchObject({ created: 1 });
    const rows = await listCampaignRecipients(workspaceId, campaignId);
    expect(rows.find((row) => row.kind === "follow_up")).toMatchObject({
      state: "draft",
      toAddress: right,
    });
  });
});

describe("merging two contacts", () => {
  it("moves the other contact's waiting emails to the address that stays", async () => {
    const { workspaceId, userId, contactId, recipient, approve, addContact } = await setup();
    const kept = `kept-${randomUUID()}@example.com`;
    const keepId = await addContact("Mara E.", kept);
    await approve();
    expect(await mergeContacts(workspaceId, keepId, contactId, userId)).toMatchObject({
      ok: true,
      movedRecipients: 1,
    });
    expect(await recipient()).toMatchObject({
      state: "draft",
      toAddress: kept,
      errorCode: ADDRESS_CHANGED,
    });
  });
});
