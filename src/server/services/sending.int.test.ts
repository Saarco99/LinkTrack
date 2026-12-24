import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  createChannelAccount,
  createPlayableTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { createDeliveredRecipient } from "@tests/integration/opt-out-fixtures";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import type { OutgoingMessage, SendOutcome } from "@/server/channels/types";
import { encrypt } from "@/server/crypto/encryption";
import { hashListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  channelAccount,
  contact,
  listenLink,
  listenLinkToken,
  message,
  messageTransition,
  track,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { STUCK_SENDING_MS } from "@/server/domain/sending";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import { grantPlan } from "@/server/repositories/billing";
import {
  addRecipients,
  approveMessages,
  cancelMessage,
  createCampaign,
  listCampaignRecipients,
  markMessageSent,
  reopenMessage,
  saveCampaignTemplate,
} from "@/server/repositories/campaigns";
import { createContact, eraseContact, updateContact } from "@/server/repositories/contacts";
import { recordManualReply } from "@/server/repositories/replies";
import { listAccountsWithWork } from "@/server/repositories/sending";
import { suspendUser, unsuspendUser } from "./admin-users";
import { openListenLink } from "./listening";
import { mergeContacts } from "./contact-merge";
import { optOutByListenToken, optOutSenderName } from "./opt-out";
import {
  findNotContactable,
  markContactOptedOut,
  recordOptOut,
  recordRecipientOptOut,
} from "./suppression";
import { saveCatalogSettings } from "./catalog";
import { emailAdapterFor } from "./email-adapters";
import { sendNextEmail, type SendingDeps } from "./sending";

// Fictional people and example.com addresses only (CLAUDE.md §9). No mail
// server: a fake adapter records what would have gone out.

// Lets one test make the catalog lookup fail, as a lost database connection would.
const catalogLookup = vi.hoisted(() => ({ fails: false }));
vi.mock("./catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./catalog")>();
  return {
    ...actual,
    catalogForMessage: async (...args: Parameters<typeof actual.catalogForMessage>) => {
      if (catalogLookup.fails) throw new Error("connection terminated");
      return actual.catalogForMessage(...args);
    },
  };
});

const APP_URL = "https://linktrack.example.com";
const mailpitIds: string[] = [];
afterAll(() => deleteMessages(mailpitIds));
const TEMPLATE = {
  subject: "New track for {{first_name}}: {{track}}",
  body: "Hi {{first_name}},\n\n{{track}}\n{{listen_link}}\n\n{{artist}}",
};

async function contactIn(workspaceId: string, name: string, email: string) {
  const parsed = parseContactInput({ name, email });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const saved = await createContact(workspaceId, parsed.contact);
  if (!saved.ok) throw new Error(saved.error);
  return saved.id;
}

async function setup(options: { dailyCap?: number; people?: number } = {}) {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await db().insert(workspaceMember).values({ workspaceId, userId: owner.id, role: "owner" });
  await saveArtistProfile(workspaceId, {
    displayName: "Nova Lights",
    bio: undefined,
    signature: undefined,
    links: {},
  });
  const [trackRow] = await db()
    .insert(track)
    .values({ workspaceId, title: "Night Drive" })
    .returning({ id: track.id });
  if (!trackRow) throw new Error("no track");
  const accountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
  );
  if (options.dailyCap !== undefined) {
    await db()
      .update(channelAccount)
      .set({ dailyCap: options.dailyCap })
      .where(eq(channelAccount.id, accountId));
  }
  const created = await createCampaign(
    workspaceId,
    {
      name: "Night Drive promo",
      trackId: trackRow.id,
      channelAccountId: accountId,
      linkExpiryDays: 30,
      allowDownload: false,
    },
    owner.id,
  );
  if (!created.ok) throw new Error(created.field);
  const names = ["Mara Example", "Ines Example", "Theo Example"].slice(0, options.people ?? 1);
  const contactIds: string[] = [];
  for (const name of names) {
    const first = name.split(" ")[0]?.toLowerCase() ?? "x";
    contactIds.push(await contactIn(workspaceId, name, `${first}-${randomUUID()}@example.com`));
  }
  await addRecipients(workspaceId, created.id, contactIds, owner.id);
  await saveCampaignTemplate(workspaceId, created.id, TEMPLATE);
  return {
    workspaceId,
    accountId,
    campaignId: created.id,
    userId: owner.id,
    contactIds,
    trackId: trackRow.id,
  };
}

function fakeDeps(outcome: (message: OutgoingMessage) => SendOutcome, start: Date) {
  const sent: OutgoingMessage[] = [];
  let clock = start.getTime();
  const deps: SendingDeps = {
    now: () => new Date(clock),
    random: () => 0,
    appUrl: APP_URL,
    adapterFor: () => ({
      channel: "email",
      mode: "automatic",
      send: async (outgoing) => {
        sent.push(outgoing);
        return outcome(outgoing);
      },
    }),
  };
  return { deps, sent, advance: (ms: number) => (clock += ms) };
}

const delivered = (outgoing: OutgoingMessage): SendOutcome => ({
  kind: "sent",
  providerMessageId: `<${outgoing.messageId}@example.com>`,
});

async function messageRow(messageId: string) {
  const [row] = await db().select().from(message).where(eq(message.id, messageId));
  return row;
}

describe("sending approved email", () => {
  it("queues on approval and sends a fresh link with a visible opt-out footer by default", async () => {
    const { workspaceId, accountId, campaignId, userId, contactIds } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(recipient?.state).toBe("queued");
    expect(await listAccountsWithWork()).toContainEqual({ workspaceId, accountId });

    const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });

    expect(sent).toHaveLength(1);
    const outgoing = sent[0];
    const token = /\/l\/([A-Za-z0-9_-]{22})/.exec(outgoing?.body ?? "")?.[1];
    expect(token).toBeDefined();
    expect(outgoing?.subject).toBe("New track for Mara: Night Drive");
    expect(outgoing?.body).toContain("Not for you? Let me know here:");
    expect(outgoing?.body).toContain(`/l/${token}/opt-out`);
    expect(outgoing?.headers).toEqual({});
    expect(outgoing?.messageId).toBe(recipient?.messageId);

    const row = await messageRow(recipient?.messageId ?? "");
    expect(row).toMatchObject({ state: "sent", attempts: 1, errorCode: null });
    expect(row?.smtpMessageId).toBe(`<${recipient?.messageId}@example.com>`);
    const [link] = await db()
      .select({
        tokenHash: listenLinkToken.tokenHash,
        messageId: listenLinkToken.messageId,
        expiresAt: listenLink.expiresAt,
      })
      .from(listenLink)
      .innerJoin(listenLinkToken, eq(listenLinkToken.listenLinkId, listenLink.id))
      .where(eq(listenLink.campaignRecipientId, recipient?.recipientId ?? ""));
    expect(link?.tokenHash).toBe(hashListenToken(token ?? ""));
    expect(link?.messageId).toBe(recipient?.messageId);
    expect(link?.expiresAt).toBeInstanceOf(Date);
    const [person] = await db()
      .select({ lastContactedAt: contact.lastContactedAt })
      .from(contact)
      .where(eq(contact.id, contactIds[0] ?? ""));
    expect(person?.lastContactedAt).toEqual(new Date("2026-12-16T09:00:00Z"));
    const transitions = await db()
      .select({
        from: messageTransition.fromState,
        to: messageTransition.toState,
        actor: messageTransition.actorKind,
      })
      .from(messageTransition)
      .where(eq(messageTransition.messageId, recipient?.messageId ?? ""));
    expect(transitions).toHaveLength(5);
    expect(transitions.map((step) => `${step.from ?? "new"}>${step.to}:${step.actor}`)).toEqual(
      expect.arrayContaining([
        "new>draft:user",
        "draft>approved:user",
        "approved>queued:system",
        "queued>sending:worker",
        "sending>sent:worker",
      ]),
    );

    // Nothing left to send.
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
  });

  it("adds the optional one-click headers when the account setting is enabled", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup();
    await db()
      .update(channelAccount)
      .set({ listUnsubscribeHeader: true })
      .where(eq(channelAccount.id, accountId));
    await approveMessages(workspaceId, campaignId, null, userId);

    const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    const outgoing = sent[0];
    expect(outgoing?.headers?.["List-Unsubscribe"]).toMatch(
      /^<https:\/\/linktrack\.example\.com\/l\/[A-Za-z0-9_-]{22}\/unsubscribe>$/,
    );
    expect(outgoing?.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(outgoing?.body).toContain("/opt-out");
  });

  it("leaves the opt-out line out when the artist turned it off, and still sends the link", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup();
    await db()
      .update(workspace)
      .set({ optOutLineEnabled: false })
      .where(eq(workspace.id, workspaceId));
    await approveMessages(workspaceId, campaignId, null, userId);

    const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    const outgoing = sent[0];
    expect(outgoing?.body).toMatch(/\/l\/[A-Za-z0-9_-]{22}/);
    expect(outgoing?.body).not.toContain("Not for you? Let me know here:");
    expect(outgoing?.body).not.toContain("/opt-out");
  });

  it("holds queued email while the owner is suspended and sends it after", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup({ people: 2 });
    const [admin] = await db()
      .insert(user)
      .values({ name: "Ada Admin", email: `admin-${randomUUID()}@example.com` })
      .returning({ id: user.id });
    if (!admin) throw new Error("no admin");
    await approveMessages(workspaceId, campaignId, null, userId);
    const { deps, sent, advance } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));

    expect(await suspendUser({ actorUserId: admin.id, userId, reason: "Spam reports" })).toEqual({
      ok: true,
    });
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "paused" });
    expect(await listAccountsWithWork()).not.toContainEqual({ workspaceId, accountId });
    const queued = await db()
      .select({ state: message.state })
      .from(message)
      .where(eq(message.workspaceId, workspaceId));
    expect(queued.map((row) => row.state)).toEqual(["queued", "queued"]);
    expect(sent).toHaveLength(0);

    expect(await unsuspendUser({ actorUserId: admin.id, userId })).toEqual({ ok: true });
    expect(await listAccountsWithWork()).toContainEqual({ workspaceId, accountId });
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    const token = /\/l\/([A-Za-z0-9_-]{22})/.exec(sent[0]?.body ?? "")?.[1];
    if (!token) throw new Error("no token in the sent email");

    // Recipients are not punished: links already sent keep working.
    await suspendUser({ actorUserId: admin.id, userId, reason: "Spam reports" });
    advance(60_000);
    expect(await openListenLink(token, new Date("2026-12-16T09:05:00Z"))).not.toBeNull();
  });

  it("waits for the pace gap between two emails", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup({ people: 2 });
    await approveMessages(workspaceId, campaignId, null, userId);
    const start = new Date("2026-12-16T09:00:00Z");
    const { deps, sent, advance } = fakeDeps(delivered, start);
    await sendNextEmail(workspaceId, accountId, deps);
    // random() = 0 picks the shortest gap: 30 seconds.
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({
      kind: "wait",
      at: new Date(start.getTime() + 30_000),
    });
    advance(30_000);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    expect(sent).toHaveLength(2);
  });

  it("stops at the daily cap for 24 hours", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup({ dailyCap: 1, people: 2 });
    await approveMessages(workspaceId, campaignId, null, userId);
    const start = new Date("2026-12-16T09:00:00Z");
    const { deps, advance } = fakeDeps(delivered, start);
    await sendNextEmail(workspaceId, accountId, deps);
    advance(60 * 60 * 1000);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({
      kind: "wait",
      at: new Date(start.getTime() + 24 * 60 * 60 * 1000),
    });
  });

  it("cancels a message whose recipient opted out after approval", async () => {
    const { workspaceId, accountId, campaignId, userId, contactIds } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    await recordOptOut(workspaceId, contactIds[0] ?? "", {
      source: "manual",
      actor: { kind: "user", userId },
    });
    const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "continue" });
    expect(sent).toHaveLength(0);
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(recipient).toMatchObject({ state: "cancelled", errorCode: "opted_out" });
  });

  it("says a waiting email's contact was merged, not deleted, and still sends the kept one's", async () => {
    const { workspaceId, accountId, campaignId, userId, contactIds } = await setup({ people: 2 });
    await approveMessages(workspaceId, campaignId, null, userId);
    const [keepId = "", otherId = ""] = contactIds;
    const before = await listCampaignRecipients(workspaceId, campaignId);
    const messageOf = (id: string) => before.find((row) => row.contactId === id)?.messageId ?? "";
    expect(await mergeContacts(workspaceId, keepId, otherId, userId)).toMatchObject({
      unlinkedRecipients: 1,
    });

    const { deps, sent, advance } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
    await sendNextEmail(workspaceId, accountId, deps);
    advance(24 * 60 * 60 * 1000);
    await sendNextEmail(workspaceId, accountId, deps);
    expect(sent).toHaveLength(1);
    expect(await messageRow(messageOf(keepId))).toMatchObject({ state: "sent" });
    expect(await messageRow(messageOf(otherId))).toMatchObject({
      state: "cancelled",
      attempts: 0,
      errorCode: "contact_merged",
    });
  });

  it("retries a send that never reached the server, with a new token", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    let first = true;
    const start = new Date("2026-12-16T09:00:00Z");
    const { deps, sent, advance } = fakeDeps((outgoing) => {
      if (!first) return delivered(outgoing);
      first = false;
      return { kind: "not_delivered", code: "unreachable" };
    }, start);

    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "retry" });
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(await messageRow(recipient?.messageId ?? "")).toMatchObject({
      state: "queued",
      attempts: 1,
      errorCode: "unreachable",
    });
    // The account waits for the backoff (one minute after the first attempt).
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({
      kind: "wait",
      at: new Date(start.getTime() + 60_000),
    });
    advance(60_000);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    expect(sent.map((outgoing) => outgoing.messageId)).toEqual([
      recipient?.messageId,
      recipient?.messageId,
    ]);
    expect(sent[0]?.body).not.toEqual(sent[1]?.body);
  });

  it("keeps the first email's listening and opt-out links working after a follow-up", async () => {
    const { workspaceId, accountId, campaignId, userId, contactIds } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    const start = new Date("2026-12-16T09:00:00Z");
    const { deps, sent, advance } = fakeDeps(delivered, start);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    const [initial] = await listCampaignRecipients(workspaceId, campaignId);
    const initialRow = await messageRow(initial?.messageId ?? "");
    const [followUp] = await db()
      .insert(message)
      .values({
        workspaceId,
        campaignRecipientId: initial?.recipientId ?? "",
        kind: "follow_up",
        channelAccountId: accountId,
        toAddress: initialRow?.toAddress ?? null,
        subject: "Re: New track",
        body: "Hi Mara, a gentle nudge:\n{{listen_link}}",
      })
      .returning({ id: message.id });
    expect(await approveMessages(workspaceId, campaignId, [followUp?.id ?? ""], userId)).toEqual({
      approved: 1,
    });
    const [linkBefore] = await db()
      .select({ expiresAt: listenLink.expiresAt })
      .from(listenLink)
      .where(eq(listenLink.campaignRecipientId, initial?.recipientId ?? ""));

    advance(7 * 24 * 60 * 60 * 1000);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    const tokens = sent.map(
      (outgoing) => /\/l\/([A-Za-z0-9_-]{22})/.exec(outgoing.body)?.[1] ?? "",
    );
    expect(tokens).toHaveLength(2);
    expect(new Set(tokens).size).toBe(2);
    for (const outgoing of sent) {
      const token = /\/l\/([A-Za-z0-9_-]{22})/.exec(outgoing.body)?.[1] ?? "";
      expect(outgoing.body).toContain(`/l/${token}/opt-out`);
    }

    const now = new Date(start.getTime() + 8 * 24 * 60 * 60 * 1000);
    for (const token of tokens) {
      expect(await openListenLink(token, now)).not.toBeNull();
      expect(await optOutSenderName(token, now)).toBe("Nova Lights");
    }
    const [linkAfter] = await db()
      .select({ expiresAt: listenLink.expiresAt })
      .from(listenLink)
      .where(eq(listenLink.campaignRecipientId, initial?.recipientId ?? ""));
    expect(linkAfter?.expiresAt).toEqual(linkBefore?.expiresAt);
    const tokenRows = await db()
      .select({ messageId: listenLinkToken.messageId })
      .from(listenLinkToken)
      .where(eq(listenLinkToken.workspaceId, workspaceId));
    expect(tokenRows.map((row) => row.messageId).sort()).toEqual(
      [initial?.messageId, followUp?.id].sort(),
    );

    // The opt-out link in the first email still works after the follow-up.
    await optOutByListenToken(tokens[0] ?? "", "unsubscribe_link");
    expect((await findNotContactable(workspaceId, contactIds)).has(contactIds[0] ?? "")).toBe(true);
  });

  it("opts out through the follow-up's own link", async () => {
    const { workspaceId, accountId, campaignId, userId, contactIds } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    const start = new Date("2026-12-16T09:00:00Z");
    const { deps, sent, advance } = fakeDeps(delivered, start);
    await sendNextEmail(workspaceId, accountId, deps);
    const [initial] = await listCampaignRecipients(workspaceId, campaignId);
    const [followUp] = await db()
      .insert(message)
      .values({
        workspaceId,
        campaignRecipientId: initial?.recipientId ?? "",
        kind: "follow_up",
        channelAccountId: accountId,
        toAddress: (await messageRow(initial?.messageId ?? ""))?.toAddress ?? null,
        subject: "Re: New track",
        body: "Hi Mara\n{{listen_link}}",
      })
      .returning({ id: message.id });
    await approveMessages(workspaceId, campaignId, [followUp?.id ?? ""], userId);
    advance(7 * 24 * 60 * 60 * 1000);
    await sendNextEmail(workspaceId, accountId, deps);
    const token = /\/l\/([A-Za-z0-9_-]{22})/.exec(sent[1]?.body ?? "")?.[1] ?? "";
    await optOutByListenToken(token, "unsubscribe_link");
    expect((await findNotContactable(workspaceId, contactIds)).has(contactIds[0] ?? "")).toBe(true);
  });

  describe("when the contact's address changed after approval", () => {
    /** An approved email to an old address whose contact has a new one since. */
    async function movedAfterApproval() {
      const context = await setup();
      const { workspaceId, campaignId, userId, contactIds } = context;
      const contactId = contactIds[0] ?? "";
      const [before] = await db().select().from(contact).where(eq(contact.id, contactId));
      const oldAddress = before?.email ?? "";
      await approveMessages(workspaceId, campaignId, null, userId);
      const parsed = parseContactInput({
        name: "Mara Example",
        email: `mara-new-${randomUUID()}@example.com`,
      });
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
      expect(await updateContact(workspaceId, contactId, parsed.contact, userId)).toMatchObject({
        ok: true,
      });
      const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
      const messageId = recipient?.messageId ?? "";
      expect(await messageRow(messageId)).toMatchObject({
        state: "queued",
        toAddress: oldAddress,
      });
      return { ...context, oldAddress, messageId };
    }

    it("cancels the email when the address it goes to opted out", async () => {
      const { workspaceId, accountId, oldAddress, messageId } = await movedAfterApproval();
      const other = await contactIn(workspaceId, "Olive Example", oldAddress);
      await recordOptOut(workspaceId, other, {
        source: "unsubscribe_link",
        actor: { kind: "recipient" },
      });

      const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
      expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "continue" });
      expect(sent).toHaveLength(0);
      expect(await messageRow(messageId)).toMatchObject({
        state: "cancelled",
        attempts: 0,
        errorCode: "address_opted_out",
      });
    });

    it("cancels the email when that address opts out after its contact was erased", async () => {
      const { workspaceId, accountId, userId, oldAddress, messageId } = await movedAfterApproval();
      const other = await contactIn(workspaceId, "Olive Example", oldAddress);
      const { recipientId } = await createDeliveredRecipient(workspaceId, other, {
        toAddress: oldAddress,
      });
      expect(await eraseContact(workspaceId, other, userId)).toBe(true);
      expect(await recordRecipientOptOut(workspaceId, recipientId, "unsubscribe_link")).toEqual({
        ok: true,
        added: 1,
      });

      const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
      expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "continue" });
      expect(sent).toHaveLength(0);
      expect(await messageRow(messageId)).toMatchObject({
        state: "cancelled",
        attempts: 0,
        errorCode: "address_opted_out",
      });
    });

    it("cancels the email when the address it goes to is marked do not contact", async () => {
      const { workspaceId, accountId, oldAddress, messageId } = await movedAfterApproval();
      const other = await contactIn(workspaceId, "Olive Example", oldAddress);
      await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, other));

      const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
      expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "continue" });
      expect(sent).toHaveLength(0);
      expect(await messageRow(messageId)).toMatchObject({
        state: "cancelled",
        attempts: 0,
        errorCode: "address_do_not_contact",
      });
    });

    describe("and now belongs to someone who opted out before it was added to them", () => {
      /**
       * Olive opts out while only her SoundCloud profile is known, and the
       * artist adds the address later. With `optedOut: false` she never objects.
       */
      async function addressAddedLater({ optedOut = true } = {}) {
        const context = await movedAfterApproval();
        const { workspaceId, userId, oldAddress } = context;
        const soundcloudUrl = `https://soundcloud.com/olive-example-${randomUUID().slice(0, 8)}`;
        const olive = await createContact(workspaceId, oliveWith({ soundcloudUrl }));
        if (!olive.ok) throw new Error(olive.error);
        if (optedOut) await markContactOptedOut(workspaceId, olive.id, userId);
        expect(
          await updateContact(
            workspaceId,
            olive.id,
            oliveWith({ soundcloudUrl, email: oldAddress }),
            userId,
          ),
        ).toMatchObject({ ok: true });
        return { ...context, oliveId: olive.id };
      }

      function oliveWith(fields: { soundcloudUrl?: string; email?: string }) {
        const parsed = parseContactInput({ name: "Olive Example", ...fields });
        if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
        return parsed.contact;
      }

      type Context = Awaited<ReturnType<typeof addressAddedLater>>;

      async function expectCancelled({ workspaceId, accountId, messageId }: Context) {
        const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
        expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "continue" });
        expect(sent).toHaveLength(0);
        expect(await messageRow(messageId)).toMatchObject({
          state: "cancelled",
          attempts: 0,
          errorCode: "address_opted_out",
        });
      }

      async function expectSent({ workspaceId, accountId, oldAddress }: Context) {
        const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
        await sendNextEmail(workspaceId, accountId, deps);
        expect(sent.map((email) => email.to.address)).toEqual([oldAddress]);
      }

      it("cancels the email", async () => {
        await expectCancelled(await addressAddedLater());
      });

      it("cancels the email after that contact is erased", async () => {
        const context = await addressAddedLater();
        expect(await eraseContact(context.workspaceId, context.oliveId, context.userId)).toBe(true);
        await expectCancelled(context);
      });

      it("cancels the email after the profile they opted out with is removed", async () => {
        const context = await addressAddedLater();
        const { workspaceId, userId, oldAddress, oliveId } = context;
        await updateContact(workspaceId, oliveId, oliveWith({ email: oldAddress }), userId);
        expect((await findNotContactable(workspaceId, [oliveId])).get(oliveId)).toBe("opted_out");
        await expectCancelled(context);
      });

      it("still sends when that contact never opted out and is edited", async () => {
        const context = await addressAddedLater({ optedOut: false });
        const { workspaceId, userId, oldAddress, oliveId } = context;
        await updateContact(workspaceId, oliveId, oliveWith({ email: oldAddress }), userId);
        await expectSent(context);
      });

      it("still sends when that contact never opted out and is erased", async () => {
        const context = await addressAddedLater({ optedOut: false });
        await eraseContact(context.workspaceId, context.oliveId, context.userId);
        await expectSent(context);
      });
    });

    it("says why at approval, and refuses it, until the address is allowed again", async () => {
      const { workspaceId, accountId, campaignId, userId, oldAddress, messageId } =
        await movedAfterApproval();
      const olive = await contactIn(workspaceId, "Olive Example", oldAddress);
      const flag = (doNotContact: boolean) =>
        db().update(contact).set({ doNotContact }).where(eq(contact.id, olive));
      const view = async () => (await listCampaignRecipients(workspaceId, campaignId))[0];
      await flag(true);
      const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
      await sendNextEmail(workspaceId, accountId, deps);
      expect(await view()).toMatchObject({
        state: "cancelled",
        errorCode: "address_do_not_contact",
        notContactable: null,
        addressBlock: "address_do_not_contact",
      });

      expect(await reopenMessage(workspaceId, messageId, userId)).toBe(true);
      expect(await view()).toMatchObject({
        state: "draft",
        errorCode: null,
        addressBlock: "address_do_not_contact",
      });
      expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 0 });
      expect(await approveMessages(workspaceId, campaignId, [messageId], userId)).toEqual({
        approved: 0,
      });
      expect(await messageRow(messageId)).toMatchObject({ state: "draft" });

      await flag(false);
      expect((await view())?.addressBlock).toBeNull();
      expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 1 });
      expect(sent).toHaveLength(0);
    });

    it("ignores an opt-out from the same address in another workspace", async () => {
      const { workspaceId, accountId, oldAddress } = await movedAfterApproval();
      const elsewhere = await createWorkspace();
      const other = await contactIn(elsewhere, "Olive Example", oldAddress);
      await recordOptOut(elsewhere, other, {
        source: "unsubscribe_link",
        actor: { kind: "recipient" },
      });

      const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
      expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
      expect(sent.map((outgoing) => outgoing.to.address)).toEqual([oldAddress]);
    });

    it("does not blame an earlier attempt when the contact opted out or the artist cancels", async () => {
      const { workspaceId, accountId, campaignId, userId, contactIds } = await setup({ people: 2 });
      await approveMessages(workspaceId, campaignId, null, userId);
      await db()
        .update(message)
        .set({ errorCode: "timeout" })
        .where(eq(message.workspaceId, workspaceId));
      const [ines, mara] = await listCampaignRecipients(workspaceId, campaignId);
      expect(await cancelMessage(workspaceId, ines?.messageId ?? "", userId)).toBe(true);
      await markContactOptedOut(workspaceId, contactIds[0] ?? "", userId);

      const { deps } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
      expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "continue" });
      expect(await messageRow(ines?.messageId ?? "")).toMatchObject({
        state: "cancelled",
        errorCode: null,
      });
      expect(await messageRow(mara?.messageId ?? "")).toMatchObject({
        state: "cancelled",
        errorCode: "opted_out",
      });
    });

    it("still sends to the approved address when nobody objected", async () => {
      const { workspaceId, accountId, oldAddress, messageId } = await movedAfterApproval();
      await contactIn(workspaceId, "Olive Example", oldAddress);

      const { deps, sent } = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
      expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
      expect(sent.map((outgoing) => outgoing.to.address)).toEqual([oldAddress]);
      expect(await messageRow(messageId)).toMatchObject({ state: "sent" });
    });
  });

  it("cancels an approved follow-up when the recipient replied before it went out", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    const start = new Date("2026-12-16T09:00:00Z");
    const { deps, sent, advance } = fakeDeps(delivered, start);
    await sendNextEmail(workspaceId, accountId, deps);
    const [initial] = await listCampaignRecipients(workspaceId, campaignId);
    const [followUp] = await db()
      .insert(message)
      .values({
        workspaceId,
        campaignRecipientId: initial?.recipientId ?? "",
        kind: "follow_up",
        channelAccountId: accountId,
        toAddress: (await messageRow(initial?.messageId ?? ""))?.toAddress ?? null,
        subject: "Re: New track",
        body: "Hi Mara\n{{listen_link}}",
      })
      .returning({ id: message.id });
    await approveMessages(workspaceId, campaignId, [followUp?.id ?? ""], userId);
    expect(await recordManualReply(workspaceId, initial?.messageId ?? "")).toBe(true);

    advance(7 * 24 * 60 * 60 * 1000);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "continue" });
    expect(sent).toHaveLength(1);
    expect(await messageRow(followUp?.id ?? "")).toMatchObject({
      state: "cancelled",
      errorCode: "follow_up_not_needed",
    });
  });

  it("pauses the account when the login is refused, until the settings change", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    const { deps } = fakeDeps(
      () => ({ kind: "not_delivered", code: "auth_failed" }),
      new Date("2026-12-16T09:00:00Z"),
    );
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "paused" });
    const [account] = await db()
      .select({ status: channelAccount.status, lastError: channelAccount.lastError })
      .from(channelAccount)
      .where(eq(channelAccount.id, accountId));
    expect(account).toEqual({ status: "error", lastError: "auth_failed" });
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "paused" });
  });

  it("records a refused unknown address as a bounce and flags the contact", async () => {
    const { workspaceId, accountId, campaignId, userId, contactIds } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    const { deps } = fakeDeps(
      () => ({
        kind: "rejected",
        code: "recipient_refused",
        replyCode: 550,
        enhancedStatus: "5.1.1",
        bounce: { reason: "address_unknown", status: "5.1.1" },
      }),
      new Date("2026-12-16T09:00:00Z"),
    );
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "failed" });
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(await messageRow(recipient?.messageId ?? "")).toMatchObject({
      state: "failed",
      bouncedAt: new Date("2026-12-16T09:00:00Z"),
      bounceReason: "address_unknown",
      bounceStatus: "5.1.1",
    });
    const [person] = await db()
      .select({ emailBouncedAt: contact.emailBouncedAt })
      .from(contact)
      .where(eq(contact.id, contactIds[0] ?? ""));
    expect(person?.emailBouncedAt).toEqual(new Date("2026-12-16T09:00:00Z"));
  });

  it("does not flag the contact when a mailbox is full", async () => {
    const { workspaceId, accountId, campaignId, userId, contactIds } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    const { deps } = fakeDeps(
      () => ({
        kind: "rejected",
        code: "recipient_refused",
        bounce: { reason: "mailbox_full", status: "5.2.2" },
      }),
      new Date("2026-12-16T09:00:00Z"),
    );
    await sendNextEmail(workspaceId, accountId, deps);
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(await messageRow(recipient?.messageId ?? "")).toMatchObject({
      bounceReason: "mailbox_full",
    });
    const [person] = await db()
      .select({ emailBouncedAt: contact.emailBouncedAt })
      .from(contact)
      .where(eq(contact.id, contactIds[0] ?? ""));
    expect(person?.emailBouncedAt).toBeNull();
  });

  it("never sends again when it cannot know whether the email went out", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    const { deps, sent } = fakeDeps(
      () => ({ kind: "unknown", code: "connection_lost" }),
      new Date("2026-12-16T09:00:00Z"),
    );
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "failed" });
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(await messageRow(recipient?.messageId ?? "")).toMatchObject({
      state: "failed",
      errorCode: "delivery_unknown",
    });
    expect(sent).toHaveLength(1);

    // The artist found it in the Sent folder.
    expect(await markMessageSent(workspaceId, recipient?.messageId ?? "", userId)).toBe(true);
    expect(await messageRow(recipient?.messageId ?? "")).toMatchObject({ state: "sent" });
  });

  it("fails an attempt that died in `sending` instead of sending it twice", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup();
    await approveMessages(workspaceId, campaignId, null, userId);
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    const start = new Date("2026-12-16T09:00:00Z");
    await db()
      .update(message)
      .set({ state: "sending", updatedAt: new Date(start.getTime() - STUCK_SENDING_MS - 1) })
      .where(and(eq(message.workspaceId, workspaceId), eq(message.id, recipient?.messageId ?? "")));
    const { deps, sent } = fakeDeps(delivered, start);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
    expect(sent).toHaveLength(0);
    expect(await messageRow(recipient?.messageId ?? "")).toMatchObject({
      state: "failed",
      errorCode: "delivery_unknown",
    });
  });

  it("delivers a real email without optional unsubscribe headers by default (Mailpit)", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup();
    await db()
      .update(channelAccount)
      .set({ smtpHost: MAILPIT_SMTP_HOST, smtpPort: MAILPIT_SMTP_PORT, smtpSecurity: "none" })
      .where(eq(channelAccount.id, accountId));
    await approveMessages(workspaceId, campaignId, null, userId);
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    const result = await sendNextEmail(workspaceId, accountId, {
      now: () => new Date(),
      random: () => 0,
      appUrl: APP_URL,
      adapterFor: (account) => emailAdapterFor(account),
    });
    expect(result).toMatchObject({ kind: "sent" });
    const caught = await waitForMessage(`to:"${recipient?.toAddress}"`);
    mailpitIds.push(caught.id);
    expect(caught.headers.From).toEqual(["Nova Lights <nova@example.com>"]);
    expect(caught.headers.Subject).toEqual(["New track for Mara: Night Drive"]);
    expect(caught.text).toMatch(/https:\/\/linktrack\.example\.com\/l\/[A-Za-z0-9_-]{22}/);
    expect(caught.text).toMatch(
      /Not for you\? Let me know here:\r?\nhttps:\/\/linktrack\.example\.com\/l\/[A-Za-z0-9_-]{22}\/opt-out/,
    );
    expect(caught.headers["List-Unsubscribe"]).toBeUndefined();
    expect(caught.headers["List-Unsubscribe-Post"]).toBeUndefined();
  });

  it("delivers optional unsubscribe headers when enabled (Mailpit)", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup();
    await db()
      .update(channelAccount)
      .set({
        smtpHost: MAILPIT_SMTP_HOST,
        smtpPort: MAILPIT_SMTP_PORT,
        smtpSecurity: "none",
        listUnsubscribeHeader: true,
      })
      .where(eq(channelAccount.id, accountId));
    await approveMessages(workspaceId, campaignId, null, userId);
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(
      await sendNextEmail(workspaceId, accountId, {
        now: () => new Date(),
        random: () => 0,
        appUrl: APP_URL,
        adapterFor: (account) => emailAdapterFor(account),
      }),
    ).toMatchObject({ kind: "sent" });
    const caught = await waitForMessage(`message-id:"${recipient?.messageId}@example.com"`);
    mailpitIds.push(caught.id);
    expect(caught.headers["List-Unsubscribe"]?.[0]).toMatch(/\/unsubscribe>$/);
    expect(caught.headers["List-Unsubscribe-Post"]).toEqual(["List-Unsubscribe=One-Click"]);
    expect(caught.text).toMatch(/\/opt-out/);
  });
});

describe("the catalog in emails", () => {
  const LISTEN = /https:\/\/linktrack\.example\.com\/l\/[A-Za-z0-9_-]{22}/;
  const CATALOG = /https:\/\/linktrack\.example\.com\/c\/[A-Za-z0-9_-]{22}/;

  async function catalogSetup(plan: "pro" | "basic", template = TEMPLATE) {
    const ready = await setup();
    if (plan === "pro") {
      await grantPlan({
        workspaceId: ready.workspaceId,
        plan: "pro",
        endsAt: null,
        note: "test",
        grantedBy: null,
      });
    }
    // Saved with plans off, so a Basic workspace can hold a catalog it no longer has.
    const saved = await saveCatalogSettings(ready.workspaceId, {
      inEmails: true,
      audience: "everyone",
      lists: [],
      tiers: [],
      words: {},
      tracks: [
        {
          trackId: await createPlayableTrack(ready.workspaceId, "Harbour Lights"),
          download: "off",
        },
      ],
    });
    expect(saved).toEqual({ ok: true });
    await saveCampaignTemplate(ready.workspaceId, ready.campaignId, template);
    await approveMessages(ready.workspaceId, ready.campaignId, null, ready.userId);
    const fake = fakeDeps(delivered, new Date("2026-12-16T09:00:00Z"));
    fake.deps.plansOn = true;
    return { ...ready, ...fake };
  }

  async function followUp(
    ready: Awaited<ReturnType<typeof catalogSetup>>,
    body: string,
  ): Promise<void> {
    const [initial] = await listCampaignRecipients(ready.workspaceId, ready.campaignId);
    const initialRow = await messageRow(initial?.messageId ?? "");
    const [row] = await db()
      .insert(message)
      .values({
        workspaceId: ready.workspaceId,
        campaignRecipientId: initial?.recipientId ?? "",
        kind: "follow_up",
        channelAccountId: ready.accountId,
        toAddress: initialRow?.toAddress ?? null,
        subject: "Re: New track",
        body,
      })
      .returning({ id: message.id });
    await approveMessages(ready.workspaceId, ready.campaignId, [row?.id ?? ""], ready.userId);
    ready.advance(7 * 24 * 60 * 60 * 1000);
  }

  it("adds the catalog line under the listening link, and keeps one address for the person", async () => {
    const ready = await catalogSetup("pro");
    const { workspaceId, accountId, deps, sent } = ready;
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    const first = sent[0]?.body ?? "";
    expect(first).toMatch(new RegExp(`${LISTEN.source}\nMore of my music: (${CATALOG.source})\n`));
    const address = CATALOG.exec(first)?.[0];

    await followUp(ready, "Hi Mara, a gentle nudge:\n{{listen_link}}\nAlso: {{catalog_link}}");
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    expect(CATALOG.exec(sent[1]?.body ?? "")?.[0]).toBe(address);
  });

  it("adds no catalog line to a follow-up that has no catalog_link", async () => {
    const ready = await catalogSetup("pro");
    expect(await sendNextEmail(ready.workspaceId, ready.accountId, ready.deps)).toMatchObject({
      kind: "sent",
    });
    await followUp(ready, "Hi Mara, a gentle nudge:\n{{listen_link}}");
    expect(await sendNextEmail(ready.workspaceId, ready.accountId, ready.deps)).toMatchObject({
      kind: "sent",
    });
    expect(ready.sent[1]?.body).not.toContain("/c/");
  });

  it("leaves the catalog out of a Basic workspace's email, line and all", async () => {
    const ready = await catalogSetup("basic", {
      subject: TEMPLATE.subject,
      body: "Hi {{first_name}},\n{{listen_link}}\nMore: {{catalog_link}}\n\n{{artist}}",
    });
    expect(await sendNextEmail(ready.workspaceId, ready.accountId, ready.deps)).toMatchObject({
      kind: "sent",
    });
    const body = ready.sent[0]?.body ?? "";
    expect(body).not.toContain("/c/");
    expect(body).not.toContain("More:");
    expect(body).not.toContain("{{");
  });

  it("adds an HTML part with both links as buttons when the setting is on and Pro has it", async () => {
    const ready = await catalogSetup("pro");
    await db()
      .update(workspace)
      .set({ emailButtons: true })
      .where(eq(workspace.id, ready.workspaceId));
    expect(await sendNextEmail(ready.workspaceId, ready.accountId, ready.deps)).toMatchObject({
      kind: "sent",
    });
    const outgoing = ready.sent[0];
    const listen = LISTEN.exec(outgoing?.body ?? "")?.[0] ?? "";
    const catalogUrl = CATALOG.exec(outgoing?.body ?? "")?.[0] ?? "";
    expect(outgoing?.html).toContain(`<a href="${listen}" class="lt-button" style=`);
    expect(outgoing?.html).toContain(`<a href="${catalogUrl}" class="lt-button" style=`);
    expect(outgoing?.html).not.toContain("<img");
  });

  it("sends the email without the catalog line when the catalog lookup fails", async () => {
    const ready = await catalogSetup("pro");
    catalogLookup.fails = true;
    try {
      expect(await sendNextEmail(ready.workspaceId, ready.accountId, ready.deps)).toMatchObject({
        kind: "sent",
      });
    } finally {
      catalogLookup.fails = false;
    }
    const body = ready.sent[0]?.body ?? "";
    expect(body).toMatch(LISTEN);
    expect(body).not.toContain("/c/");
    expect(body).not.toContain("More of my music");
    const [recipient] = await listCampaignRecipients(ready.workspaceId, ready.campaignId);
    expect(await messageRow(recipient?.messageId ?? "")).toMatchObject({ state: "sent" });
  });

  it("sends plain text only when the setting is on but the plan is Basic", async () => {
    const ready = await catalogSetup("basic");
    await db()
      .update(workspace)
      .set({ emailButtons: true })
      .where(eq(workspace.id, ready.workspaceId));
    expect(await sendNextEmail(ready.workspaceId, ready.accountId, ready.deps)).toMatchObject({
      kind: "sent",
    });
    expect(ready.sent[0]?.html).toBeUndefined();
  });
});
