import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createChannelAccount, createWorkspace } from "@tests/integration/fixtures";
import { deliverToGreenMail, GREENMAIL_HOST, GREENMAIL_IMAP_PORT } from "@tests/support/greenmail";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { channelAccount, contact, message, reply, track, user } from "@/server/db/schema";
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
  const [trackRow] = await db()
    .insert(track)
    .values({ workspaceId, title: "Night Drive" })
    .returning({ id: track.id });
  if (!trackRow) throw new Error("no track");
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
      trackId: trackRow.id,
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
    });
  });

  it("lets the artist log a reply by hand, once", async () => {
    const { workspaceId, messageId } = await setup();
    expect(await recordManualReply(workspaceId, messageId)).toBe(true);
    expect(await recordManualReply(workspaceId, messageId)).toBe(false);
    expect(await repliesFor(messageId)).toEqual([
      { source: "manual", snippet: null, imapUid: null },
    ]);
  });
});
