import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createPlayableTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import {
  deliverRawToGreenMail,
  deliverToGreenMail,
  GREENMAIL_HOST,
  GREENMAIL_IMAP_PORT,
} from "@tests/support/greenmail";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { channelAccount, contact, message, reply, user } from "@/server/db/schema";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import {
  addRecipients,
  approveMessages,
  createCampaign,
  listCampaignRecipients,
  saveCampaignTemplate,
} from "@/server/repositories/campaigns";
import { listReplyAccounts, recordManualReply } from "@/server/repositories/replies";
import { syncReplies } from "./replies";
import { sendNextEmail } from "./sending";

// Fictional people and example.com addresses only (CLAUDE.md §9). The promo
// goes out through a fake adapter; the reply arrives in GreenMail, which
// LinkTrack then reads over real IMAP.

async function setup() {
  const inbox = `nova-${randomUUID()}@example.com`;
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await saveArtistProfile(workspaceId, {
    displayName: "Nova Lights",
    bio: undefined,
    signature: undefined,
    links: {},
  });
  const trackId = await createPlayableTrack(workspaceId);
  const accountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "x", imapPassword: "any" })),
  );
  await db()
    .update(channelAccount)
    .set({
      fromEmail: inbox,
      imapHost: GREENMAIL_HOST,
      imapPort: GREENMAIL_IMAP_PORT,
      imapSecurity: "none",
      imapUsername: inbox,
    })
    .where(eq(channelAccount.id, accountId));
  const created = await createCampaign(
    workspaceId,
    {
      name: "Night Drive promo",
      trackId: trackId,
      channelAccountId: accountId,
      linkExpiryDays: 30,
      allowDownload: false,
    },
    owner.id,
  );
  if (!created.ok) throw new Error(created.field);
  const mara = `mara-${randomUUID()}@example.com`;
  const [person] = await db()
    .insert(contact)
    .values({ workspaceId, name: "Mara Example", email: mara, emailNormalized: mara })
    .returning({ id: contact.id });
  if (!person) throw new Error("no contact");
  await addRecipients(workspaceId, created.id, [person.id], owner.id);
  await saveCampaignTemplate(workspaceId, created.id, {
    subject: "{{track}}",
    body: "Hi {{first_name}},\n{{listen_link}}",
  });
  await approveMessages(workspaceId, created.id, null, owner.id);
  await sendNextEmail(workspaceId, accountId, {
    now: () => new Date(),
    random: () => 0,
    appUrl: "https://linktrack.example.com",
    adapterFor: () => ({
      channel: "email",
      mode: "automatic",
      send: async (outgoing) => ({
        kind: "sent",
        providerMessageId: `<${outgoing.messageId}@example.com>`,
      }),
    }),
  });
  const [sent] = await listCampaignRecipients(workspaceId, created.id);
  const [row] = await db()
    .select({ smtpMessageId: message.smtpMessageId })
    .from(message)
    .where(eq(message.id, sent?.messageId ?? ""));
  return {
    workspaceId,
    accountId,
    inbox,
    mara,
    messageId: sent?.messageId ?? "",
    smtpMessageId: row?.smtpMessageId ?? "",
  };
}

/** A standard delivery report (RFC 3464), as a relay sends it back. */
function bounceReport(input: {
  to: string;
  failed: string;
  status: string;
  action?: "failed" | "delayed";
  returnedMessageId?: string;
}): string {
  const boundary = `dsn-${randomUUID()}`;
  const returned = input.returnedMessageId
    ? [
        `--${boundary}`,
        "Content-Type: text/rfc822-headers",
        "",
        `From: Nova Lights <${input.to}>`,
        `To: ${input.failed}`,
        "Subject: Night Drive",
        `Message-ID: ${input.returnedMessageId}`,
        "",
      ]
    : [];
  return [
    "From: Mail Delivery System <mailer-daemon@relay.example.com>",
    `To: ${input.to}`,
    "Subject: Undelivered Mail Returned to Sender",
    `Message-ID: <dsn-${randomUUID()}@relay.example.com>`,
    // As mail servers send it, so a report is not left out as an automatic answer.
    "Auto-Submitted: auto-replied",
    "MIME-Version: 1.0",
    `Content-Type: multipart/report; report-type=delivery-status; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=us-ascii",
    "",
    "Your message could not be delivered.",
    "",
    `--${boundary}`,
    "Content-Type: message/delivery-status",
    "",
    "Reporting-MTA: dns; relay.example.com",
    "",
    `Final-Recipient: rfc822; ${input.failed}`,
    `Action: ${input.action ?? "failed"}`,
    `Status: ${input.status}`,
    "",
    ...returned,
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

async function bounceOf(messageId: string) {
  const [row] = await db()
    .select({
      state: message.state,
      bounceReason: message.bounceReason,
      bounceStatus: message.bounceStatus,
      bounced: message.bouncedAt,
    })
    .from(message)
    .where(eq(message.id, messageId));
  return row;
}

async function contactBouncedAt(email: string) {
  const [row] = await db()
    .select({ at: contact.emailBouncedAt })
    .from(contact)
    .where(eq(contact.emailNormalized, email));
  return row?.at ?? null;
}

async function repliesFor(messageId: string) {
  return db()
    .select({ source: reply.source, snippet: reply.snippet, imapUid: reply.imapUid })
    .from(reply)
    .where(eq(reply.messageId, messageId));
}

describe("reply detection over IMAP", () => {
  it("records a reply to a promo and nothing about other mail", async () => {
    const { workspaceId, accountId, inbox, mara, messageId, smtpMessageId } = await setup();
    expect(await listReplyAccounts()).toContainEqual({ workspaceId, accountId });

    await deliverToGreenMail({
      from: `Someone Else <other-${randomUUID()}@example.com>`,
      to: inbox,
      subject: "Unrelated",
      text: "Not about the promo.",
      messageId: `<${randomUUID()}@example.com>`,
    });
    await deliverToGreenMail({
      from: `Mara Example <${mara}>`,
      to: inbox,
      subject: "Re: Night Drive",
      text: `Love it, playing it Saturday!\n\nOn Tue, Nova Lights <${inbox}> wrote:\n> Hi Mara`,
      messageId: `<${randomUUID()}@example.com>`,
      inReplyTo: smtpMessageId,
      references: smtpMessageId,
    });

    expect(await syncReplies(workspaceId, accountId)).toEqual({
      kind: "synced",
      read: 2,
      found: 1,
      bounced: 0,
    });
    expect(await repliesFor(messageId)).toEqual([
      { source: "imap", snippet: "Love it, playing it Saturday!", imapUid: expect.any(Number) },
    ]);
    const [cursor] = await db()
      .select({ lastUid: channelAccount.imapLastUid, validity: channelAccount.imapUidValidity })
      .from(channelAccount)
      .where(eq(channelAccount.id, accountId));
    expect(cursor?.lastUid).toBeGreaterThan(0);
    expect(cursor?.validity).toBeGreaterThan(0);

    // The next run reads only new mail and adds nothing twice.
    expect(await syncReplies(workspaceId, accountId)).toEqual({
      kind: "synced",
      read: 0,
      found: 0,
      bounced: 0,
    });
  });

  it("takes no out-of-office answer for a reply, and still finds the real one", async () => {
    const { workspaceId, accountId, inbox, mara, messageId, smtpMessageId } = await setup();
    const answer = {
      from: `Mara Example <${mara}>`,
      to: inbox,
      inReplyTo: smtpMessageId,
      references: smtpMessageId,
    };
    await deliverToGreenMail({
      ...answer,
      subject: "Automatic reply: Night Drive",
      text: "I am away until January 4 and will listen when I am back.",
      messageId: `<${randomUUID()}@example.com>`,
      headers: { "Auto-Submitted": "auto-replied" },
    });
    expect(await syncReplies(workspaceId, accountId)).toMatchObject({ read: 1, found: 0 });
    expect(await repliesFor(messageId)).toEqual([]);

    await deliverToGreenMail({
      ...answer,
      subject: "Re: Night Drive",
      text: "Back now. This one is great!",
      messageId: `<${randomUUID()}@example.com>`,
    });
    expect(await syncReplies(workspaceId, accountId)).toMatchObject({ read: 1, found: 1 });
    expect(await repliesFor(messageId)).toMatchObject([
      { snippet: "Back now. This one is great!" },
    ]);
  });

  it("lets the artist log a reply by hand, once", async () => {
    const { workspaceId, messageId } = await setup();
    expect(await recordManualReply(workspaceId, messageId)).toBe(true);
    expect(await recordManualReply(workspaceId, messageId)).toBe(false);
    expect(await repliesFor(messageId)).toEqual([
      { source: "manual", snippet: null, imapUid: null },
    ]);
  });

  it("records a bounce report for a promo, never as a reply", async () => {
    const { workspaceId, accountId, inbox, mara, messageId, smtpMessageId } = await setup();
    await deliverRawToGreenMail(
      inbox,
      bounceReport({ to: inbox, failed: mara, status: "5.1.1", returnedMessageId: smtpMessageId }),
    );

    expect(await syncReplies(workspaceId, accountId)).toEqual({
      kind: "synced",
      read: 1,
      found: 0,
      bounced: 1,
    });
    expect(await bounceOf(messageId)).toEqual({
      state: "sent",
      bounceReason: "address_unknown",
      bounceStatus: "5.1.1",
      bounced: expect.any(Date),
    });
    expect(await repliesFor(messageId)).toEqual([]);
    expect(await contactBouncedAt(mara)).toEqual(expect.any(Date));
  });

  it("matches a report without the Message-ID by the only promo sent to that address", async () => {
    const { workspaceId, accountId, inbox, mara, messageId } = await setup();
    await deliverRawToGreenMail(inbox, bounceReport({ to: inbox, failed: mara, status: "5.2.2" }));

    expect(await syncReplies(workspaceId, accountId)).toMatchObject({ bounced: 1 });
    expect(await bounceOf(messageId)).toMatchObject({ bounceReason: "mailbox_full" });
    // A full mailbox is not an address that does not exist.
    expect(await contactBouncedAt(mara)).toBeNull();
  });

  it("ignores a delay warning: only a final failure is a bounce", async () => {
    const { workspaceId, accountId, inbox, mara, messageId, smtpMessageId } = await setup();
    await deliverRawToGreenMail(
      inbox,
      bounceReport({
        to: inbox,
        failed: mara,
        status: "4.4.7",
        action: "delayed",
        returnedMessageId: smtpMessageId,
      }),
    );

    expect(await syncReplies(workspaceId, accountId)).toMatchObject({ found: 0, bounced: 0 });
    expect(await bounceOf(messageId)).toMatchObject({ bounceReason: null, bounced: null });
    expect(await repliesFor(messageId)).toEqual([]);
  });
});
