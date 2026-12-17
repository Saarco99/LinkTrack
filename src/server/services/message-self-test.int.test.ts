import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import { env } from "@/lib/env";
import { db } from "@/server/db/client";
import { campaign, campaignRecipient, listenLink, message, user } from "@/server/db/schema";
import { emailAccountInputSchema } from "@/server/domain/email-account";
import { getEmailAccount, saveEmailAccount } from "@/server/repositories/channel-accounts";
import { eq } from "drizzle-orm";
import { defaultOptOutLine } from "./opt-out-line";
import { sendMessageToSelf } from "./message-self-test";

const caught: string[] = [];
afterAll(() => deleteMessages(caught));

/** A workspace with a Mailpit account and one email draft to a fictional DJ. */
async function draftThroughMailpit(channel: "email" | "soundcloud" = "email") {
  const workspaceId = await createWorkspace();
  const email = `robin-${randomUUID()}@example.com`;
  const [member] = await db()
    .insert(user)
    .values({ name: "Robin Example", email })
    .returning({ id: user.id });
  if (!member) throw new Error("no user");
  const input = emailAccountInputSchema(null).parse({
    fromName: "Nova Lights",
    fromEmail: "nova@example.com",
    smtpHost: MAILPIT_SMTP_HOST,
    smtpPort: String(MAILPIT_SMTP_PORT),
    smtpSecurity: "none",
    smtpUsername: "nova@example.com",
    smtpPassword: "mailpit-accepts-anything",
    dailyCap: "50",
    paceMinSeconds: "30",
    paceMaxSeconds: "90",
  });
  const saved = await saveEmailAccount(workspaceId, member.id, input);
  if (!saved.ok) throw new Error(saved.error);
  const account = await getEmailAccount(workspaceId);
  if (!account) throw new Error("no account");
  const trackId = await createTrack(workspaceId);
  const [created] = await db()
    .insert(campaign)
    .values({
      workspaceId,
      trackId,
      channelAccountId: account.id,
      name: "Promo",
      linkExpiryDays: 30,
    })
    .returning({ id: campaign.id });
  if (!created) throw new Error("no campaign");
  const [recipient] = await db()
    .insert(campaignRecipient)
    .values({ workspaceId, campaignId: created.id, channel })
    .returning({ id: campaignRecipient.id });
  if (!recipient) throw new Error("no recipient");
  const [draft] = await db()
    .insert(message)
    .values({
      workspaceId,
      campaignRecipientId: recipient.id,
      channelAccountId: account.id,
      toAddress: "mara@example.com",
      subject: channel === "email" ? "Mara, a new one for your Friday set" : null,
      body: "Hi Mara,\n\nThis one is for you: {{listen_link}}\n\nNova",
    })
    .returning({ id: message.id });
  if (!draft) throw new Error("no message");
  return {
    workspaceId,
    messageId: draft.id,
    member: { userId: member.id, email, name: "Robin Example" },
  };
}

describe("sendMessageToSelf", () => {
  it("sends the exact message to the artist, never to the recipient, and counts nothing", async () => {
    const { workspaceId, messageId, member } = await draftThroughMailpit();
    expect(await sendMessageToSelf(workspaceId, member, messageId)).toEqual({ ok: true });

    const caughtMessage = await waitForMessage(`to:"${member.email}"`);
    caught.push(caughtMessage.id);
    const body = caughtMessage.text.replaceAll("\r\n", "\n");
    expect(caughtMessage.headers.Subject).toEqual(["Mara, a new one for your Friday set"]);
    expect(body).toContain("Hi Mara,");
    expect(body).toMatch(new RegExp(`${env().APP_URL.replace(/\/+$/, "")}/l/[A-Za-z0-9_-]{20,}`));
    expect(body).not.toContain("{{listen_link}}");
    expect(body).toContain(defaultOptOutLine().split("{")[0]?.trim() ?? "");
    await expect(waitForMessage(`to:"mara@example.com"`, 1_000)).rejects.toThrow(/no message/);
    // The test link's token is never stored, so no listening link exists.
    expect(
      await db().select().from(listenLink).where(eq(listenLink.workspaceId, workspaceId)),
    ).toEqual([]);
  });

  it("refuses another workspace's message and non-email messages", async () => {
    const { messageId, member } = await draftThroughMailpit();
    const other = await createWorkspace();
    expect(await sendMessageToSelf(other, member, messageId)).toEqual({
      ok: false,
      error: "not_found",
    });
    const soundcloud = await draftThroughMailpit("soundcloud");
    expect(
      await sendMessageToSelf(soundcloud.workspaceId, soundcloud.member, soundcloud.messageId),
    ).toEqual({ ok: false, error: "not_email" });
  });
});
