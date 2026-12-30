import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createPlayableTrack,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import { emailAdapterFor } from "@/server/services/email-adapters";
import { encrypt } from "@/server/crypto/encryption";
import { generateListenToken, hashListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  campaign,
  channelAccount,
  contact,
  listenLink,
  listenLinkToken,
  message,
  messageTransition,
  track,
  trackAsset,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { copyAssistedMessage } from "@/server/services/assisted-queue";
import { saveCatalogSettings } from "@/server/services/catalog";
import { mergeContacts } from "@/server/services/contact-merge";
import { sendNextEmail, type SendingDeps } from "@/server/services/sending";
import {
  findNotContactable,
  recordOptOut,
  recordRecipientOptOut,
} from "@/server/services/suppression";
import { saveArtistProfile } from "./artist-profile";
import {
  checkAssisted,
  countAssistedByChannel,
  clearNotContactable,
  listAssistedQueue,
  markAssistedSent,
  removeFromAssistedQueue,
  takeBackToEdit,
} from "./assisted-queue";
import { countWaitingMessages } from "./release-day";
import {
  addRecipientChannels,
  approveMessages,
  createCampaign,
  cancelMessage,
  listCampaignRecipients,
  removeRecipient,
  reopenMessage,
  saveCampaignTemplate,
} from "./campaigns";
import { createContact, eraseContact, updateContact } from "./contacts";
import { createDueFollowUpDrafts } from "./follow-ups";
import { getHomeSummary } from "./home";
import { findListenLinkByTokenHash, storeListenToken } from "./listen-links";
import { applyMessageTransition } from "./messages";
import { claimNextEmail, ensureListenLink } from "./sending";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const APP_URL = "http://localhost:3000";
const TEMPLATE = {
  subject: "New track for {{first_name}}",
  body: "Hi {{first_name}},\n\n{{track}} is yours to hear first:\n{{listen_link}}\n\n{{artist}}",
};
const DAY_MS = 24 * 60 * 60 * 1000;
const mailpitIds: string[] = [];
afterAll(() => deleteMessages(mailpitIds));

async function contactIn(workspaceId: string, fields: Record<string, unknown>): Promise<string> {
  const parsed = parseContactInput(fields);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const saved = await createContact(workspaceId, parsed.contact);
  if (!saved.ok) throw new Error(saved.error);
  return saved.id;
}

/** A campaign with Mara on email and SoundCloud, both approved. */
async function setup(
  address = "mara@example.com",
  options: { template?: typeof TEMPLATE; soundcloudLink?: boolean } = {},
) {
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
  const trackId = options.soundcloudLink
    ? await createTrack(workspaceId)
    : await createPlayableTrack(workspaceId);
  if (options.soundcloudLink) {
    await db()
      .insert(trackAsset)
      .values({
        workspaceId,
        trackId: trackId,
        kind: "soundcloud_secret",
        purpose: "stream",
        urlEncrypted: encrypt("asset-url", "https://soundcloud.com/nova-lights/night-drive/s-Ab12"),
        urlDisplay: "soundcloud.com/nova-lights/night-drive/s-•••••",
        isPrimary: true,
      });
  }
  const accountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "mailpit-accepts-any-password" })),
  );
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
  const campaignId = created.id;
  const mara = await contactIn(workspaceId, {
    name: "Mara Example",
    email: address,
    soundcloudUrl: "mara-example",
  });
  await addRecipientChannels(
    workspaceId,
    campaignId,
    [
      { contactId: mara, channel: "email" },
      { contactId: mara, channel: "soundcloud" },
    ],
    owner.id,
  );
  const saved = await saveCampaignTemplate(workspaceId, campaignId, options.template ?? TEMPLATE);
  if (!saved.ok) throw new Error(saved.error);
  await approveMessages(workspaceId, campaignId, null, owner.id);
  const recipients = await listCampaignRecipients(workspaceId, campaignId);
  const soundcloud = recipients.find((row) => row.channel === "soundcloud");
  const email = recipients.find((row) => row.channel === "email");
  if (!soundcloud || !email) throw new Error("recipients missing");
  return { workspaceId, userId: owner.id, accountId, campaignId, mara, soundcloud, email };
}

async function stateOf(messageId: string) {
  const [row] = await db()
    .select({ state: message.state, sentAt: message.sentAt, errorCode: message.errorCode })
    .from(message)
    .where(eq(message.id, messageId));
  return row;
}

function tokenIn(text: string): string {
  const match = /\/l\/([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/.exec(text);
  if (!match?.[1]) throw new Error("no listening link in the copied text");
  return match[1];
}

describe("removing someone from the campaign", () => {
  /** The copied link was played, so there is something to lose. */
  async function played(recipientId: string) {
    const [link] = await db()
      .update(listenLink)
      .set({ plays: 2 })
      .where(eq(listenLink.campaignRecipientId, recipientId))
      .returning({ id: listenLink.id });
    if (!link) throw new Error("no link");
    return async () => {
      const [row] = await db()
        .select({ plays: listenLink.plays })
        .from(listenLink)
        .where(eq(listenLink.id, link.id));
      return row?.plays;
    };
  }

  async function removable(workspaceId: string, campaignId: string, recipientId: string) {
    const rows = await listCampaignRecipients(workspaceId, campaignId);
    return rows.find((row) => row.recipientId === recipientId)?.removable;
  }

  it("is refused after a copy, when the person opts out before Mark as sent", async () => {
    const { workspaceId, userId, campaignId, mara, soundcloud } = await setup();
    const { recipientId, messageId } = soundcloud;
    expect(await copyAssistedMessage(workspaceId, messageId, { appUrl: APP_URL })).toMatchObject({
      ok: true,
    });
    const plays = await played(recipientId);
    await recordOptOut(workspaceId, mara, { source: "manual", actor: { kind: "user", userId } });
    expect(await markAssistedSent(workspaceId, messageId, userId)).toEqual({
      ok: false,
      error: "opted_out",
    });
    expect((await stateOf(messageId))?.state).toBe("cancelled");

    expect(await removable(workspaceId, campaignId, recipientId)).toBe(false);
    expect(await removeRecipient(workspaceId, recipientId)).toBe(false);
    expect(await plays()).toBe(2);
  });

  it("is refused after a copy and Remove from list, also once it is a draft again", async () => {
    const { workspaceId, userId, campaignId, soundcloud } = await setup();
    const { recipientId, messageId } = soundcloud;
    await copyAssistedMessage(workspaceId, messageId, { appUrl: APP_URL });
    const plays = await played(recipientId);
    expect(await removeFromAssistedQueue(workspaceId, messageId, userId)).toEqual({ ok: true });

    expect(await removable(workspaceId, campaignId, recipientId)).toBe(false);
    expect(await removeRecipient(workspaceId, recipientId)).toBe(false);
    expect(await reopenMessage(workspaceId, messageId, userId)).toBe(true);
    expect(await removable(workspaceId, campaignId, recipientId)).toBe(false);
    expect(await removeRecipient(workspaceId, recipientId)).toBe(false);
    expect(await plays()).toBe(2);
  });

  it("warns when the track came out meanwhile, and takes the message back to edit it", async () => {
    const { workspaceId, userId, campaignId, soundcloud } = await setup();
    const { messageId } = soundcloud;
    const outdated = async () =>
      (await listAssistedQueue(workspaceId)).map((item) => [item.messageId, item.outdated]);
    expect(await outdated()).toContainEqual([messageId, false]);
    const [sent] = await db()
      .select({ trackId: campaign.trackId })
      .from(campaign)
      .where(eq(campaign.id, campaignId));
    const trackId = sent?.trackId ?? "";
    const waiting = await countWaitingMessages(workspaceId, trackId);
    expect(waiting).toBeGreaterThan(0);
    expect(await countWaitingMessages(await createWorkspace(), trackId)).toBe(0);

    await db()
      .update(track)
      .set({
        releasedAt: new Date(Date.now() + 60_000),
        releaseDaySetAt: new Date(),
        status: "released",
      })
      .where(eq(track.id, trackId));
    expect(await outdated()).toContainEqual([messageId, true]);

    expect(await takeBackToEdit(await createWorkspace(), messageId, userId)).toMatchObject({
      ok: false,
    });
    expect(await takeBackToEdit(workspaceId, messageId, userId)).toEqual({ ok: true, campaignId });
    const row = (await listCampaignRecipients(workspaceId, campaignId)).find(
      (one) => one.messageId === messageId,
    );
    expect(row?.state).toBe("draft");
    expect(row?.body).toContain("{{listen_link}}");
    expect(await countWaitingMessages(workspaceId, trackId)).toBe(waiting - 1);
    // It left the list, so a second press changes nothing.
    expect(await takeBackToEdit(workspaceId, messageId, userId)).toMatchObject({ ok: false });
  });

  it("notices that the link was opened, and marks nothing by itself", async () => {
    const { workspaceId, userId, soundcloud } = await setup();
    const { messageId, recipientId } = soundcloud;
    const opened = async () => (await listAssistedQueue(workspaceId))[0]?.opened;
    const visit = (lastActivityAt: Date) =>
      db()
        .update(listenLink)
        .set({ firstViewedAt: lastActivityAt, lastActivityAt })
        .where(eq(listenLink.campaignRecipientId, recipientId));
    expect(await opened()).toBe(false);
    await copyAssistedMessage(workspaceId, messageId, { appUrl: APP_URL });
    expect(await opened()).toBe(false);
    // Before this copy, so it says nothing about this message.
    await visit(new Date(Date.now() - DAY_MS));
    expect(await opened()).toBe(false);
    await visit(new Date(Date.now() + 1000));
    expect(await opened()).toBe(true);
    expect(await stateOf(messageId)).toMatchObject({ state: "awaiting_manual" });

    expect(await markAssistedSent(workspaceId, messageId, userId)).toEqual({ ok: true });
    expect(await listAssistedQueue(workspaceId)).toEqual([]);
  });

  it("asks for a new copy after a copied message was edited and approved again", async () => {
    const { workspaceId, userId, campaignId, soundcloud } = await setup();
    const { messageId } = soundcloud;
    const copied = async () =>
      (await listAssistedQueue(workspaceId)).find((item) => item.messageId === messageId)?.copied;
    expect(await copyAssistedMessage(workspaceId, messageId, { appUrl: APP_URL })).toMatchObject({
      ok: true,
    });
    expect(await copied()).toBe(true);

    expect(await takeBackToEdit(workspaceId, messageId, userId)).toMatchObject({ ok: true });
    expect(await approveMessages(workspaceId, campaignId, [messageId], userId)).toMatchObject({
      approved: 1,
    });
    expect(await copied()).toBe(false);
    expect(await markAssistedSent(workspaceId, messageId, userId)).toEqual({
      ok: false,
      error: "not_copied",
    });

    expect(await copyAssistedMessage(workspaceId, messageId, { appUrl: APP_URL })).toMatchObject({
      ok: true,
    });
    expect(await markAssistedSent(workspaceId, messageId, userId)).toEqual({ ok: true });
  });

  it("says whether a copied message can still be marked as sent, and changes nothing", async () => {
    const { workspaceId, userId, mara, soundcloud } = await setup();
    const { messageId } = soundcloud;
    const check = () => checkAssisted(workspaceId, messageId);
    const name = "Mara Example";
    expect(await check()).toEqual({ ok: false, error: "not_copied", name });
    await copyAssistedMessage(workspaceId, messageId, { appUrl: APP_URL });
    expect(await check()).toEqual({ ok: true });
    // Another artist learns nothing about it.
    expect(await checkAssisted(await createWorkspace(), messageId)).toEqual({
      ok: false,
      error: "not_found",
      name: "",
    });

    await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, mara));
    expect(await check()).toEqual({ ok: false, error: "do_not_contact", name });
    // Only looked at: marking it as sent is what takes it off the list.
    expect((await stateOf(messageId))?.state).toBe("awaiting_manual");

    await db().update(contact).set({ doNotContact: false }).where(eq(contact.id, mara));
    expect(await markAssistedSent(workspaceId, messageId, userId)).toEqual({ ok: true });
    expect(await check()).toEqual({ ok: false, error: "not_waiting", name });
  });

  it("works for a message that was never copied", async () => {
    const { workspaceId, userId, campaignId, soundcloud } = await setup();
    const { recipientId, messageId } = soundcloud;
    expect(await removeFromAssistedQueue(workspaceId, messageId, userId)).toEqual({ ok: true });
    expect(await removable(workspaceId, campaignId, recipientId)).toBe(true);
    expect(await removeRecipient(workspaceId, recipientId)).toBe(true);
  });

  it("works for an email whose link was issued for a try that never left", async () => {
    const { workspaceId, userId, accountId, campaignId, email } = await setup();
    const { recipientId, messageId } = email;
    expect(await claimNextEmail(workspaceId, accountId)).toMatchObject({ kind: "claimed" });
    expect(
      await applyMessageTransition(db(), {
        workspaceId,
        messageId,
        event: "requeue",
        actor: "worker",
      }),
    ).toMatchObject({ ok: true });
    expect(await cancelMessage(workspaceId, messageId, userId)).toBe(true);
    expect(await removable(workspaceId, campaignId, recipientId)).toBe(true);
    expect(await removeRecipient(workspaceId, recipientId)).toBe(true);
  });

  it("waits for a copy in progress, then is refused", async () => {
    const { workspaceId, userId, soundcloud } = await setup();
    const { recipientId, messageId } = soundcloud;
    let removal: Promise<boolean> | undefined;
    await db().transaction(async (tx) => {
      // What a copy and Remove from list do, not committed yet.
      await tx.select().from(message).where(eq(message.id, messageId)).for("update");
      const linkId = await ensureListenLink(tx, workspaceId, recipientId, { allowDownload: false });
      expect(
        await storeListenToken(
          workspaceId,
          linkId,
          { hash: generateListenToken().hash, issuedAt: new Date(), messageId },
          tx,
        ),
      ).toMatchObject({ ok: true });
      expect(
        await applyMessageTransition(tx, {
          workspaceId,
          messageId,
          event: "cancel",
          actor: "user",
          actorUserId: userId,
        }),
      ).toMatchObject({ ok: true });
      removal = removeRecipient(workspaceId, recipientId);
      await expect
        .poll(async () => {
          const { rows } = await db().execute(
            sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          );
          return rows.length;
        })
        .toBeGreaterThan(0);
    });
    expect(await removal).toBe(false);
  });
});

describe("assisted queue", () => {
  it("lists only the workspace's SoundCloud, Trackstack and Instagram messages waiting for the artist", async () => {
    const { workspaceId, campaignId, mara, soundcloud } = await setup();

    expect(await listAssistedQueue(workspaceId)).toEqual([
      expect.objectContaining({
        messageId: soundcloud.messageId,
        campaignId,
        contactId: mara,
        name: "Mara Example",
        channel: "soundcloud",
        kind: "initial",
        profileUrl: "https://soundcloud.com/mara-example",
        copied: false,
        notContactable: null,
      }),
    ]);
    expect((await listAssistedQueue(workspaceId))[0]?.body).toContain("{{listen_link}}");
    const one = new Map([["soundcloud", 1]]);
    expect(await countAssistedByChannel(workspaceId)).toEqual(one);
    expect(await countAssistedByChannel(workspaceId, { campaignId })).toEqual(one);
    expect(await listAssistedQueue(workspaceId, { contactId: mara })).toHaveLength(1);
    expect(await listAssistedQueue(workspaceId, { contactId: randomUUID() })).toEqual([]);
    expect(await listAssistedQueue(workspaceId, { channel: "soundcloud" })).toHaveLength(1);
    expect(await listAssistedQueue(workspaceId, { channel: "whatsapp" })).toEqual([]);
    expect(await getHomeSummary(workspaceId)).toMatchObject({
      awaitingManual: 1,
      awaitingChannels: ["soundcloud"],
    });
    expect(await countAssistedByChannel(workspaceId, { campaignId: randomUUID() })).toEqual(
      new Map(),
    );

    const other = await createWorkspace();
    expect(await listAssistedQueue(other)).toEqual([]);
    expect(await countAssistedByChannel(other)).toEqual(new Map());
    expect(await copyAssistedMessage(other, soundcloud.messageId, { appUrl: APP_URL })).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("sends the email through the send job and leaves the SoundCloud message to the artist", async () => {
    const address = `mara-${randomUUID()}@example.com`;
    const { workspaceId, accountId, soundcloud, email } = await setup(address);
    await db()
      .update(channelAccount)
      .set({ smtpHost: MAILPIT_SMTP_HOST, smtpPort: MAILPIT_SMTP_PORT, smtpSecurity: "none" })
      .where(eq(channelAccount.id, accountId));
    const deps: SendingDeps = {
      now: () => new Date(),
      random: () => 0,
      appUrl: APP_URL,
      adapterFor: (account) => emailAdapterFor(account),
    };

    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    const caught = await waitForMessage(`to:"${address}"`);
    mailpitIds.push(caught.id);
    expect(caught.text).toContain("Hi Mara,");
    expect(await stateOf(email.messageId)).toMatchObject({ state: "sent" });
    // Nothing else is queued for the account: the SoundCloud message waits for the artist.
    await db()
      .update(channelAccount)
      .set({ nextSendAt: null })
      .where(eq(channelAccount.id, accountId));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
    expect(await stateOf(soundcloud.messageId)).toMatchObject({ state: "awaiting_manual" });
  });

  it("issues a token for the message on every copy and marks it sent", async () => {
    const { workspaceId, userId, mara, soundcloud, email } = await setup();

    // Without a copy, what went out could not carry the private link.
    expect(await markAssistedSent(workspaceId, soundcloud.messageId, userId)).toEqual({
      ok: false,
      error: "not_copied",
    });
    // Email goes out through the send job, never through this list.
    expect(await copyAssistedMessage(workspaceId, email.messageId, { appUrl: APP_URL })).toEqual({
      ok: false,
      error: "not_found",
    });

    const first = await copyAssistedMessage(workspaceId, soundcloud.messageId, {
      appUrl: APP_URL,
    });
    if (!first.ok) throw new Error(first.error);
    const token = tokenIn(first.text);
    expect(first.text).toContain("Hi Mara,");
    expect(first.text).toContain(`${APP_URL}/l/${token}\n`);
    expect(first.text).toContain(`${APP_URL}/l/${token}/opt-out`);
    expect(first.profileUrl).toBe("https://soundcloud.com/mara-example");

    const link = await findListenLinkByTokenHash(hashListenToken(token));
    expect(link?.campaignRecipientId).toBe(soundcloud.recipientId);
    expect(link?.expiresAt).toBeInstanceOf(Date);
    expect((await listAssistedQueue(workspaceId))[0]?.copied).toBe(true);

    // A second copy adds a token; the first one keeps working and the expiry stays.
    const second = await copyAssistedMessage(workspaceId, soundcloud.messageId, {
      appUrl: APP_URL,
    });
    if (!second.ok) throw new Error(second.error);
    expect(tokenIn(second.text)).not.toBe(token);
    const tokens = await db()
      .select({ messageId: listenLinkToken.messageId, hash: listenLinkToken.tokenHash })
      .from(listenLinkToken)
      .where(eq(listenLinkToken.workspaceId, workspaceId))
      .orderBy(asc(listenLinkToken.issuedAt));
    expect(tokens.map((row) => row.messageId)).toEqual([
      soundcloud.messageId,
      soundcloud.messageId,
    ]);
    // Only hashes are stored.
    expect(tokens.map((row) => row.hash)).not.toContain(token);
    expect((await findListenLinkByTokenHash(hashListenToken(token)))?.expiresAt).toEqual(
      link?.expiresAt,
    );

    expect(await markAssistedSent(workspaceId, soundcloud.messageId, userId)).toEqual({
      ok: true,
    });
    expect(await stateOf(soundcloud.messageId)).toMatchObject({ state: "sent" });
    expect((await stateOf(soundcloud.messageId))?.sentAt).toBeInstanceOf(Date);
    expect(
      await db()
        .select({ from: messageTransition.fromState, actor: messageTransition.actorKind })
        .from(messageTransition)
        .where(
          and(
            eq(messageTransition.messageId, soundcloud.messageId),
            eq(messageTransition.toState, "sent"),
          ),
        ),
    ).toEqual([{ from: "awaiting_manual", actor: "user" }]);
    const [contacted] = await db()
      .select({ lastContactedAt: contact.lastContactedAt })
      .from(contact)
      .where(eq(contact.id, mara));
    expect(contacted?.lastContactedAt).toBeInstanceOf(Date);
    expect(await countAssistedByChannel(workspaceId)).toEqual(new Map());
    expect(await markAssistedSent(workspaceId, soundcloud.messageId, userId)).toEqual({
      ok: false,
      error: "not_waiting",
    });
  });

  it("gives {{listen_link}} and {{soundcloud_link}} one token, by email and by copy", async () => {
    const address = `mara-${randomUUID()}@example.com`;
    const { workspaceId, accountId, soundcloud, email } = await setup(address, {
      soundcloudLink: true,
      template: {
        subject: "New track for {{first_name}}",
        body: "Hi {{first_name}},\n\n{{listen_link}}\nOr on SoundCloud: {{soundcloud_link}}",
      },
    });
    const tokensOf = async (messageId: string) =>
      db()
        .select({ hash: listenLinkToken.tokenHash })
        .from(listenLinkToken)
        .where(eq(listenLinkToken.messageId, messageId));

    const copied = await copyAssistedMessage(workspaceId, soundcloud.messageId, {
      appUrl: APP_URL,
    });
    if (!copied.ok) throw new Error(copied.error);
    const copyToken = tokenIn(copied.text);
    expect(copied.text).toContain(
      `${APP_URL}/l/${copyToken}\nOr on SoundCloud: ${APP_URL}/l/${copyToken}/soundcloud`,
    );
    expect(copied.text).not.toContain("soundcloud.com/nova-lights");
    expect(await tokensOf(soundcloud.messageId)).toEqual([{ hash: hashListenToken(copyToken) }]);

    await db()
      .update(channelAccount)
      .set({ smtpHost: MAILPIT_SMTP_HOST, smtpPort: MAILPIT_SMTP_PORT, smtpSecurity: "none" })
      .where(eq(channelAccount.id, accountId));
    expect(
      await sendNextEmail(workspaceId, accountId, {
        now: () => new Date(),
        random: () => 0,
        appUrl: APP_URL,
        adapterFor: (account) => emailAdapterFor(account),
      }),
    ).toMatchObject({ kind: "sent" });
    const caught = await waitForMessage(`to:"${address}"`);
    mailpitIds.push(caught.id);
    const emailToken = tokenIn(caught.text);
    expect(caught.text).toContain(`${APP_URL}/l/${emailToken}/soundcloud`);
    expect(caught.text).not.toContain("soundcloud.com/nova-lights");
    expect(await tokensOf(email.messageId)).toEqual([{ hash: hashListenToken(emailToken) }]);
  });

  it("takes a message off the list when the person opted out, before copy or before sent", async () => {
    const { workspaceId, userId, mara, soundcloud } = await setup();
    await recordOptOut(workspaceId, mara, { source: "manual", actor: { kind: "user", userId } });

    expect((await listAssistedQueue(workspaceId))[0]?.notContactable).toBe("opted_out");
    // The artist cannot send it, so it counts nowhere.
    expect(await countAssistedByChannel(workspaceId)).toEqual(new Map());
    expect((await getHomeSummary(workspaceId)).awaitingManual).toBe(0);
    expect(
      await copyAssistedMessage(workspaceId, soundcloud.messageId, { appUrl: APP_URL }),
    ).toEqual({ ok: false, error: "opted_out" });
    expect(await stateOf(soundcloud.messageId)).toMatchObject({
      state: "cancelled",
      errorCode: "opted_out",
    });
    expect(
      await db()
        .select({ id: listenLinkToken.id })
        .from(listenLinkToken)
        .where(eq(listenLinkToken.workspaceId, workspaceId)),
    ).toEqual([]);

    // Copied first, then the person asked to stop: marking it sent is refused.
    const again = await setup();
    const copied = await copyAssistedMessage(again.workspaceId, again.soundcloud.messageId, {
      appUrl: APP_URL,
    });
    expect(copied.ok).toBe(true);
    await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, again.mara));
    expect(
      await markAssistedSent(again.workspaceId, again.soundcloud.messageId, again.userId),
    ).toEqual({ ok: false, error: "do_not_contact" });
    expect(await stateOf(again.soundcloud.messageId)).toMatchObject({
      state: "cancelled",
      errorCode: "do_not_contact",
    });
  });

  it("says the contact was merged when their entry stayed behind", async () => {
    const { workspaceId, campaignId, userId, mara, soundcloud } = await setup();
    const keepId = await contactIn(workspaceId, {
      name: "Ines Example",
      soundcloudUrl: "ines-example",
    });
    await addRecipientChannels(
      workspaceId,
      campaignId,
      [{ contactId: keepId, channel: "soundcloud" }],
      userId,
    );
    expect(await mergeContacts(workspaceId, keepId, mara, userId)).toMatchObject({
      unlinkedRecipients: 1,
    });

    expect(
      await copyAssistedMessage(workspaceId, soundcloud.messageId, { appUrl: APP_URL }),
    ).toEqual({ ok: false, error: "contact_merged" });
    expect(await stateOf(soundcloud.messageId)).toMatchObject({
      state: "cancelled",
      errorCode: "contact_merged",
    });
  });

  it("drops a follow-up on copy once the person listened", async () => {
    const { workspaceId, userId, campaignId, soundcloud } = await setup();
    const copied = await copyAssistedMessage(workspaceId, soundcloud.messageId, {
      appUrl: APP_URL,
    });
    expect(copied.ok).toBe(true);
    await markAssistedSent(workspaceId, soundcloud.messageId, userId);

    const run = await createDueFollowUpDrafts(workspaceId, {
      bodyTemplate: "Hi {{first_name}}, did you get a chance to listen?\n{{listen_link}}",
      subjectPrefix: "Re: ",
      now: new Date(Date.now() + 8 * DAY_MS),
    });
    expect(run.created).toBe(1);
    const followUp = (await listCampaignRecipients(workspaceId, campaignId)).find(
      (row) => row.kind === "follow_up",
    );
    if (!followUp) throw new Error("no follow-up draft");
    expect(followUp).toMatchObject({ channel: "soundcloud", subject: null });
    expect(await approveMessages(workspaceId, campaignId, [followUp.messageId], userId)).toEqual({
      approved: 1,
    });
    expect(await stateOf(followUp.messageId)).toMatchObject({ state: "awaiting_manual" });

    await db()
      .update(listenLink)
      .set({ firstViewedAt: new Date() })
      .where(eq(listenLink.campaignRecipientId, soundcloud.recipientId));
    expect(await copyAssistedMessage(workspaceId, followUp.messageId, { appUrl: APP_URL })).toEqual(
      { ok: false, error: "follow_up_not_needed" },
    );
    expect(await stateOf(followUp.messageId)).toMatchObject({
      state: "cancelled",
      errorCode: "follow_up_not_needed",
    });
  });

  it("sends an Instagram message by hand: chat link, private link, opt-out, mark as sent", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const kai = await contactIn(workspaceId, {
      name: "Kai Example",
      instagramHandle: "https://www.instagram.com/Kai.Example/",
    });
    await addRecipientChannels(
      workspaceId,
      campaignId,
      [{ contactId: kai, channel: "instagram" }],
      userId,
    );
    await approveMessages(workspaceId, campaignId, null, userId);
    const instagram = (await listCampaignRecipients(workspaceId, campaignId)).find(
      (row) => row.channel === "instagram",
    );
    if (!instagram) throw new Error("no Instagram recipient");
    // No subject, and it waits for the artist instead of the send job.
    expect(instagram).toMatchObject({
      subject: null,
      toAddress: "kai.example",
      state: "awaiting_manual",
    });

    expect(
      (await listAssistedQueue(workspaceId)).find((item) => item.channel === "instagram"),
    ).toMatchObject({
      messageId: instagram.messageId,
      profileUrl: "https://ig.me/m/kai.example",
      instagramProfileUrl: "https://www.instagram.com/kai.example/",
    });

    const copied = await copyAssistedMessage(workspaceId, instagram.messageId, {
      appUrl: APP_URL,
    });
    if (!copied.ok) throw new Error(copied.error);
    const token = tokenIn(copied.text);
    expect(copied.text).toContain("Hi Kai,");
    expect(copied.text).toContain(`${APP_URL}/l/${token}/opt-out`);
    expect(copied.profileUrl).toBe("https://ig.me/m/kai.example");

    expect(await markAssistedSent(workspaceId, instagram.messageId, userId)).toEqual({
      ok: true,
    });
    expect(await stateOf(instagram.messageId)).toMatchObject({ state: "sent" });

    // Opting out from the listening page blocks the handle, also on a new contact.
    expect(
      await recordRecipientOptOut(workspaceId, instagram.recipientId, "listening_page"),
    ).toMatchObject({ ok: true });
    const again = await contactIn(workspaceId, {
      name: "Kai Again",
      instagramHandle: "@kai.example",
    });
    expect((await findNotContactable(workspaceId, [kai, again])).get(again)).toBe("opted_out");
  });

  it("sends a WhatsApp message by hand, and an opt-out still counts after the contact is deleted", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const kai = await contactIn(workspaceId, {
      name: "Kai Example",
      whatsappNumber: "+44 7700 900123",
    });
    await addRecipientChannels(
      workspaceId,
      campaignId,
      [{ contactId: kai, channel: "whatsapp" }],
      userId,
    );
    await approveMessages(workspaceId, campaignId, null, userId);
    const whatsapp = (await listCampaignRecipients(workspaceId, campaignId)).find(
      (row) => row.channel === "whatsapp",
    );
    if (!whatsapp) throw new Error("no WhatsApp recipient");
    expect(whatsapp).toMatchObject({
      subject: null,
      toAddress: "+447700900123",
      state: "awaiting_manual",
    });
    expect(
      (await listAssistedQueue(workspaceId)).find((item) => item.channel === "whatsapp"),
    ).toMatchObject({ profileUrl: "https://wa.me/447700900123", instagramProfileUrl: null });

    const copied = await copyAssistedMessage(workspaceId, whatsapp.messageId, { appUrl: APP_URL });
    if (!copied.ok) throw new Error(copied.error);
    // The private link is in the text only, never in the address that is opened.
    expect(copied.text).toContain(`${APP_URL}/l/${tokenIn(copied.text)}/opt-out`);
    expect(copied.profileUrl).toBe("https://wa.me/447700900123");
    expect(await markAssistedSent(workspaceId, whatsapp.messageId, userId)).toEqual({ ok: true });

    await eraseContact(workspaceId, kai, userId);
    expect(
      await recordRecipientOptOut(workspaceId, whatsapp.recipientId, "listening_page"),
    ).toMatchObject({ ok: true });
    const again = await contactIn(workspaceId, {
      name: "Kai Again",
      whatsappNumber: "https://wa.me/447700900123",
    });
    expect((await findNotContactable(workspaceId, [again])).get(again)).toBe("opted_out");
  });

  it("clears only messages to people who may not get one, with the reason", async () => {
    const { workspaceId, mara, soundcloud } = await setup();
    expect(await clearNotContactable(workspaceId)).toBe(0);
    expect(await stateOf(soundcloud.messageId)).toMatchObject({ state: "awaiting_manual" });

    await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, mara));
    expect(await clearNotContactable(await createWorkspace())).toBe(0);
    expect(await clearNotContactable(workspaceId, { campaignId: randomUUID() })).toBe(0);
    // The line names the people of the channel that is shown, so Clear stays there too.
    expect(await clearNotContactable(workspaceId, { channel: "whatsapp" })).toBe(0);
    expect(await clearNotContactable(workspaceId, { channel: "soundcloud" })).toBe(1);
    expect(await stateOf(soundcloud.messageId)).toMatchObject({
      state: "cancelled",
      errorCode: "do_not_contact",
    });
    expect(await listAssistedQueue(workspaceId)).toEqual([]);
  });

  it("counts and lists nothing for a contact who was deleted", async () => {
    const { workspaceId, userId, mara, soundcloud } = await setup();
    await eraseContact(workspaceId, mara, userId);
    expect(await countAssistedByChannel(workspaceId)).toEqual(new Map());
    const [left] = await listAssistedQueue(workspaceId);
    // Deleting may already have cancelled it; when it still waits, it says why.
    if (left) expect(left.notContactable).toBe("contact_gone");
    await clearNotContactable(workspaceId);
    expect(await listAssistedQueue(workspaceId)).toEqual([]);
    expect(await stateOf(soundcloud.messageId)).toMatchObject({ state: "cancelled" });
  });

  it("removes a message from the list without sending it", async () => {
    const { workspaceId, userId, soundcloud } = await setup();
    expect(
      await removeFromAssistedQueue(await createWorkspace(), soundcloud.messageId, userId),
    ).toEqual({ ok: false, error: "not_found" });
    expect(await removeFromAssistedQueue(workspaceId, soundcloud.messageId, userId)).toEqual({
      ok: true,
    });
    expect(await stateOf(soundcloud.messageId)).toMatchObject({ state: "cancelled" });
    expect(await countAssistedByChannel(workspaceId)).toEqual(new Map());
  });
});

describe("an opt-out after the profile was corrected", () => {
  const OLD = "https://soundcloud.com/mara-example";
  const REAL = "https://soundcloud.com/mara-real";

  async function correctProfile(workspaceId: string, contactId: string, userId: string) {
    const parsed = parseContactInput({ name: "Mara Example", soundcloudUrl: REAL });
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    expect(await updateContact(workspaceId, contactId, parsed.contact, userId)).toMatchObject({
      ok: true,
    });
  }

  async function copy(workspaceId: string, messageId: string) {
    const copied = await copyAssistedMessage(workspaceId, messageId, { appUrl: APP_URL });
    if (!copied.ok) throw new Error(copied.error);
    return copied.profileUrl;
  }

  /** Which of the two profiles is blocked, for whoever has it. */
  async function blocked(workspaceId: string) {
    const ids: Record<string, string> = {};
    for (const url of [OLD, REAL]) {
      const [known] = await db()
        .select({ id: contact.id })
        .from(contact)
        .where(and(eq(contact.workspaceId, workspaceId), eq(contact.soundcloudUrlNormalized, url)));
      ids[url] =
        known?.id ?? (await contactIn(workspaceId, { name: "Someone", soundcloudUrl: url }));
    }
    const reasons = await findNotContactable(workspaceId, Object.values(ids));
    return [OLD, REAL].filter((url) => reasons.has(ids[url] ?? ""));
  }

  it.each(["erased", "kept"] as const)(
    "blocks the profile it was sent to, not the one it was written for, with the contact %s",
    async (contactIs) => {
      const { workspaceId, userId, mara, soundcloud } = await setup();
      await correctProfile(workspaceId, mara, userId);
      expect(await copy(workspaceId, soundcloud.messageId)).toBe(REAL);
      expect(await markAssistedSent(workspaceId, soundcloud.messageId, userId)).toEqual({
        ok: true,
      });
      if (contactIs === "erased") await eraseContact(workspaceId, mara, userId);

      await recordRecipientOptOut(workspaceId, soundcloud.recipientId, "listening_page");
      expect(await blocked(workspaceId)).toEqual([REAL]);
    },
  );

  it.each(["marked as sent", "left waiting"] as const)(
    "blocks both when it was copied before and then %s: either may have it",
    async (then) => {
      const { workspaceId, userId, mara, soundcloud } = await setup();
      expect(await copy(workspaceId, soundcloud.messageId)).toBe(OLD);
      await correctProfile(workspaceId, mara, userId);
      if (then === "marked as sent") {
        await markAssistedSent(workspaceId, soundcloud.messageId, userId);
      }
      await eraseContact(workspaceId, mara, userId);
      expect(
        await db().$count(
          message,
          and(eq(message.workspaceId, workspaceId), sql`${message.openedAddresses} is not null`),
        ),
      ).toBe(0);

      await recordRecipientOptOut(workspaceId, soundcloud.recipientId, "listening_page");
      expect(await blocked(workspaceId)).toEqual([OLD, REAL]);
    },
  );

  it("counts both for a message copied before opened profiles were kept", async () => {
    const { workspaceId, userId, mara, soundcloud, email } = await setup();
    await copy(workspaceId, soundcloud.messageId);
    await correctProfile(workspaceId, mara, userId);
    const migration = await readFile(
      path.resolve("src/server/db/migrations/0056_erased_address.sql"),
      "utf8",
    );
    const backfill = migration.split("--> statement-breakpoint").at(-1) ?? "";
    expect(backfill).toContain('UPDATE "message"');
    const rollback = new Error("rolled back");
    let opened: Record<string, unknown> = {};
    await expect(
      db().transaction(async (tx) => {
        // It runs over the whole shared database, so it is not kept.
        await tx.update(message).set({ openedAddresses: null });
        await tx.execute(sql.raw(backfill));
        const rows = await tx
          .select({ id: message.id, opened: message.openedAddresses })
          .from(message)
          .where(eq(message.workspaceId, workspaceId));
        opened = Object.fromEntries(rows.map((row) => [row.id, row.opened]));
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(opened).toEqual({ [soundcloud.messageId]: [OLD, REAL], [email.messageId]: null });
  });
});

describe("the catalog in a copied message", () => {
  it("adds the person's catalog line under the listening link, like an email", async () => {
    const { workspaceId, soundcloud } = await setup();
    const trackId = await createPlayableTrack(workspaceId, "Harbour Lights");
    expect(
      await saveCatalogSettings(workspaceId, {
        inEmails: true,
        audience: "everyone",
        lists: [],
        tiers: [],
        words: {},
        tracks: [{ trackId, download: "off" }],
      }),
    ).toEqual({ ok: true });
    const copied = await copyAssistedMessage(workspaceId, soundcloud.messageId, {
      appUrl: APP_URL,
    });
    if (!copied.ok) throw new Error(copied.error);
    const token = tokenIn(copied.text);
    expect(copied.text).toMatch(
      new RegExp(`/l/${token}\nMore of my music: http://localhost:3000/c/[A-Za-z0-9_-]{22}\n`),
    );
  });
});
