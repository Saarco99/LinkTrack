import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { countQueries } from "@tests/integration/count-queries";
import { createChannelAccount, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  listenLinkToken,
  message,
  messageTransition,
  track,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import {
  addRecipientChannels,
  createCampaign,
  listCampaignRecipients,
  listReceivedTrack,
  saveCampaignTemplate,
  saveMessageText,
} from "@/server/repositories/campaigns";
import { createContact, updateContact } from "@/server/repositories/contacts";
import { previewCampaignRerun, runCampaignAgain } from "./campaign-rerun";
import { recordOptOut } from "./suppression";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const TEMPLATE = {
  subject: "New track for {{first_name}}: {{track}}",
  body: "Hi {{first_name}},\n\n{{track}}\n{{listen_link}}\n\nNova",
};
const again = (name: string) => `${name} (copy)`;

async function contactIn(workspaceId: string, fields: Record<string, unknown>): Promise<string> {
  const parsed = parseContactInput(fields);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const saved = await createContact(workspaceId, parsed.contact);
  if (!saved.ok) throw new Error(saved.error);
  return saved.id;
}

/** A campaign to Mara (email and SoundCloud), Ines and Quinn, with Mara's email sent. */
async function sentCampaign() {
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
  const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
  const created = await createCampaign(
    workspaceId,
    {
      name: "Night Drive promo",
      trackId: trackRow.id,
      channelAccountId: accountId,
      linkExpiryDays: 14,
      allowDownload: true,
      feedbackBeforeDownload: true,
      playLimit: 3,
    },
    owner.id,
  );
  if (!created.ok) throw new Error(created.field);
  const campaignId = created.id;
  const mara = await contactIn(workspaceId, {
    name: "Mara Example",
    email: "mara@example.com",
    soundcloudUrl: "mara-example",
  });
  const ines = await contactIn(workspaceId, { name: "Ines Example", email: "ines@example.com" });
  const quinn = await contactIn(workspaceId, { name: "Quinn Example", email: "quinn@example.com" });
  await addRecipientChannels(
    workspaceId,
    campaignId,
    [
      { contactId: mara, channel: "email" },
      { contactId: mara, channel: "soundcloud" },
      { contactId: ines, channel: "email" },
      { contactId: quinn, channel: "email" },
    ],
    owner.id,
  );
  await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
  const recipients = await listCampaignRecipients(workspaceId, campaignId);
  const maraEmail = recipients.find(
    (recipient) => recipient.contactId === mara && recipient.channel === "email",
  );
  const inesEmail = recipients.find((recipient) => recipient.contactId === ines);
  if (!maraEmail || !inesEmail) throw new Error("recipients missing");
  await saveMessageText(workspaceId, inesEmail.messageId, {
    subject: "Just for you, Ines",
    body: "Ines, this one is yours first.\n{{listen_link}}",
  });
  // Written the way the send job leaves a delivered email: a token on the link.
  await db()
    .update(message)
    .set({ state: "sent", sentAt: new Date(), approvedAt: new Date(), attempts: 1 })
    .where(eq(message.id, maraEmail.messageId));
  const [link] = await db()
    .update(listenLink)
    .set({ tokenIssuedAt: new Date(), plays: 2, playLimit: 5 })
    .where(eq(listenLink.campaignRecipientId, maraEmail.recipientId))
    .returning({ id: listenLink.id });
  if (!link) throw new Error("no link");
  await db()
    .insert(listenLinkToken)
    .values({
      workspaceId,
      listenLinkId: link.id,
      tokenHash: `hash-${randomUUID()}`,
      messageId: maraEmail.messageId,
      issuedAt: new Date(),
    });
  return {
    workspaceId,
    userId: owner.id,
    campaignId,
    trackId: trackRow.id,
    accountId,
    mara,
    ines,
    quinn,
  };
}

async function messagesOf(workspaceId: string, campaignId: string) {
  return db()
    .select({
      recipientId: campaignRecipient.id,
      contactId: campaignRecipient.contactId,
      channel: campaignRecipient.channel,
      messageId: message.id,
      state: message.state,
      subject: message.subject,
      body: message.body,
      toAddress: message.toAddress,
      channelAccountId: message.channelAccountId,
    })
    .from(campaignRecipient)
    .innerJoin(message, eq(message.campaignRecipientId, campaignRecipient.id))
    .where(
      and(
        eq(campaignRecipient.workspaceId, workspaceId),
        eq(campaignRecipient.campaignId, campaignId),
      ),
    );
}

const NO_SKIPS = { opted_out: 0, do_not_contact: 0, removed: 0, no_address: 0, email_bounced: 0 };

describe("copy a campaign", () => {
  it("copies a campaign that was never sent, too", async () => {
    const { workspaceId, campaignId, trackId, userId } = await sentCampaign();
    await db()
      .update(message)
      .set({ state: "draft", sentAt: null })
      .where(and(eq(message.workspaceId, workspaceId), eq(message.state, "sent")));
    expect(await previewCampaignRerun(workspaceId, campaignId)).toEqual({
      carried: 4,
      people: 3,
      alreadyReceived: 0,
      skipped: NO_SKIPS,
      subject: { trackId },
      subjectArchived: false,
    });
    const result = await runCampaignAgain(workspaceId, campaignId, {
      actorUserId: userId,
      formatName: again,
      trackId,
      recipients: "same",
    });
    expect(result).toMatchObject({ ok: true, copied: 4 });
  });

  it("copies the campaign as drafts with new links, and skips who may not be contacted", async () => {
    const { workspaceId, userId, campaignId, trackId, accountId, mara, ines, quinn } =
      await sentCampaign();
    await recordOptOut(workspaceId, quinn, { source: "manual", actor: { kind: "user", userId } });

    expect(await previewCampaignRerun(workspaceId, campaignId)).toEqual({
      carried: 3,
      people: 2,
      alreadyReceived: 1,
      skipped: { ...NO_SKIPS, opted_out: 1 },
      subject: { trackId },
      subjectArchived: false,
    });
    const result = await runCampaignAgain(workspaceId, campaignId, {
      actorUserId: userId,
      formatName: again,
      trackId,
      recipients: "same",
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.copied).toBe(3);
    expect(result.skipped.opted_out).toBe(1);
    expect(result.id).not.toBe(campaignId);

    const [copy] = await db().select().from(campaign).where(eq(campaign.id, result.id));
    expect(copy).toMatchObject({
      workspaceId,
      name: "Night Drive promo (copy)",
      status: "draft",
      channelAccountId: accountId,
      subjectTemplate: TEMPLATE.subject,
      bodyTemplate: TEMPLATE.body,
      linkExpiryDays: 14,
      allowDownload: true,
      feedbackBeforeDownload: true,
      playLimit: 3,
      createdBy: userId,
    });

    const copied = await messagesOf(workspaceId, result.id);
    expect(copied.map((row) => `${row.contactId}:${row.channel}`).sort()).toEqual(
      [`${mara}:email`, `${mara}:soundcloud`, `${ines}:email`].sort(),
    );
    // Nothing is approved, queued or sent: every message waits for the artist.
    expect(copied.every((row) => row.state === "draft")).toBe(true);
    const inesCopy = copied.find((row) => row.contactId === ines);
    expect(inesCopy).toMatchObject({
      subject: "Just for you, Ines",
      body: "Ines, this one is yours first.\n{{listen_link}}",
      toAddress: "ines@example.com",
      channelAccountId: accountId,
    });
    const soundcloudCopy = copied.find((row) => row.channel === "soundcloud");
    expect(soundcloudCopy?.channelAccountId).toBeNull();
    expect(soundcloudCopy?.subject).toBeNull();

    // New links: no token, no plays; the per-recipient play limit is kept.
    const links = await db()
      .select()
      .from(listenLink)
      .where(
        inArray(
          listenLink.campaignRecipientId,
          copied.map((row) => row.recipientId),
        ),
      );
    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(link).toMatchObject({ tokenIssuedAt: null, plays: 0, firstViewedAt: null });
    }
    const maraEmail = copied.find((row) => row.contactId === mara && row.channel === "email");
    expect(links.find((link) => link.campaignRecipientId === maraEmail?.recipientId)).toMatchObject(
      { playLimit: 5, allowDownload: true },
    );
    expect(
      await db()
        .select()
        .from(listenLinkToken)
        .where(
          inArray(
            listenLinkToken.listenLinkId,
            links.map((link) => link.id),
          ),
        ),
    ).toEqual([]);

    const transitions = await db()
      .select({ toState: messageTransition.toState, actorUserId: messageTransition.actorUserId })
      .from(messageTransition)
      .where(
        inArray(
          messageTransition.messageId,
          copied.map((row) => row.messageId),
        ),
      );
    expect(transitions).toHaveLength(3);
    expect(transitions.every((row) => row.toState === "draft" && row.actorUserId === userId)).toBe(
      true,
    );

    // The original is untouched.
    const original = await messagesOf(workspaceId, campaignId);
    expect(original).toHaveLength(4);
    expect(original.filter((row) => row.state === "sent")).toHaveLength(1);

    // Review warns on the copy's drafts for whoever already got the track.
    const received = await listReceivedTrack(workspaceId, result.id);
    expect(received.get(mara)).toMatchObject({ channel: "email", sentAt: expect.any(Date) });
    expect(received.has(ines)).toBe(false);
  });

  it("skips do-not-contact and unreachable contacts with their reasons", async () => {
    const { workspaceId, userId, campaignId, trackId, mara, ines } = await sentCampaign();
    const updated = parseContactInput({
      name: "Ines Example",
      email: "ines@example.com",
      doNotContact: true,
    });
    if (!updated.ok) throw new Error("invalid contact");
    await updateContact(workspaceId, ines, updated.contact, userId);
    const maraUpdate = parseContactInput({ name: "Mara Example", email: "mara@example.com" });
    if (!maraUpdate.ok) throw new Error("invalid contact");
    await updateContact(workspaceId, mara, maraUpdate.contact, userId);

    expect(await previewCampaignRerun(workspaceId, campaignId)).toEqual({
      carried: 2,
      people: 2,
      alreadyReceived: 1,
      skipped: { ...NO_SKIPS, do_not_contact: 1, no_address: 1 },
      subject: { trackId },
      subjectArchived: false,
    });
  });

  it("leaves out an email address that does not exist, and only on email", async () => {
    const { workspaceId, campaignId, mara } = await sentCampaign();
    const before = await previewCampaignRerun(workspaceId, campaignId);
    await db()
      .update(contact)
      .set({ emailBouncedAt: new Date("2026-12-16T09:05:00Z") })
      .where(eq(contact.id, mara));
    const after = await previewCampaignRerun(workspaceId, campaignId);
    expect(after?.skipped.email_bounced).toBe(1);
    expect(after?.carried).toBe((before?.carried ?? 0) - 1);
  });

  it("stays inside the workspace", async () => {
    const { campaignId, trackId, userId } = await sentCampaign();
    const other = await createWorkspace();
    expect(await previewCampaignRerun(other, campaignId)).toBeNull();
    expect(
      await runCampaignAgain(other, campaignId, {
        actorUserId: userId,
        formatName: again,
        trackId,
        recipients: "same",
      }),
    ).toEqual({ ok: false, error: "not_found" });
    expect(await db().select().from(campaign).where(eq(campaign.workspaceId, other))).toEqual([]);
  });

  it("makes nothing when nobody is left to send to", async () => {
    const { workspaceId, userId, campaignId, trackId, mara, ines, quinn } = await sentCampaign();
    for (const contactId of [mara, ines, quinn]) {
      await recordOptOut(workspaceId, contactId, {
        source: "manual",
        actor: { kind: "user", userId },
      });
    }
    expect(
      await runCampaignAgain(workspaceId, campaignId, {
        actorUserId: userId,
        formatName: again,
        trackId,
        recipients: "same",
      }),
    ).toEqual({ ok: false, error: "nobody_left" });
    expect(
      await db().select().from(campaign).where(eq(campaign.workspaceId, workspaceId)),
    ).toHaveLength(1);
  });

  it("copies only the message and settings when the artist picks people anew", async () => {
    const { workspaceId, userId, campaignId, trackId, accountId } = await sentCampaign();
    const channelTexts = { whatsapp: "Hey {{first_name}}\n{{listen_link}}" };
    await db()
      .update(campaign)
      .set({ deliverInMorning: true, channelTexts })
      .where(eq(campaign.id, campaignId));
    const result = await runCampaignAgain(workspaceId, campaignId, {
      actorUserId: userId,
      formatName: again,
      trackId,
      recipients: "new",
    });
    expect(result).toEqual({ ok: true, id: expect.any(String), copied: 0, skipped: NO_SKIPS });
    if (!result.ok) throw new Error(result.error);
    const [copy] = await db().select().from(campaign).where(eq(campaign.id, result.id));
    expect(copy).toMatchObject({
      status: "draft",
      channelAccountId: accountId,
      subjectTemplate: TEMPLATE.subject,
      bodyTemplate: TEMPLATE.body,
      channelTexts,
      linkExpiryDays: 14,
      allowDownload: true,
      playLimit: 3,
      // The artist ticks this per campaign; the dialog does not mention it.
      deliverInMorning: false,
    });
    expect(await messagesOf(workspaceId, result.id)).toEqual([]);
  });

  it("writes every message from the shared text when the track changes", async () => {
    const { workspaceId, userId, campaignId, ines } = await sentCampaign();
    const [other] = await db()
      .insert(track)
      .values({ workspaceId, title: "Morning Fog" })
      .returning({ id: track.id });
    if (!other) throw new Error("no track");
    const result = await runCampaignAgain(workspaceId, campaignId, {
      actorUserId: userId,
      formatName: again,
      trackId: other.id,
      recipients: "same",
    });
    if (!result.ok) throw new Error(result.error);
    const [copy] = await db().select().from(campaign).where(eq(campaign.id, result.id));
    expect(copy?.trackId).toBe(other.id);
    const copied = await messagesOf(workspaceId, result.id);
    expect(copied).toHaveLength(4);
    expect(copied.every((row) => row.state === "draft")).toBe(true);
    // Ines's own text was about the old track, so she gets the shared one.
    const inesCopy = copied.find((row) => row.contactId === ines);
    expect(inesCopy?.subject).toBe("New track for Ines: Morning Fog");
    expect(inesCopy?.body).toContain("Morning Fog");
    expect(copied.every((row) => !row.body?.includes("Night Drive"))).toBe(true);
    // Nobody got the new track yet.
    expect((await listReceivedTrack(workspaceId, result.id)).size).toBe(0);
  });

  it("fills the shared text with each person's nickname, or leaves it out when a value is missing", async () => {
    const { workspaceId, userId, campaignId, mara, ines } = await sentCampaign();
    await db().update(contact).set({ alias: "DJ Mara" }).where(eq(contact.id, mara));
    const [bpm] = await db()
      .insert(track)
      .values({ workspaceId, title: "Morning Fog", bpm: 124 })
      .returning({ id: track.id });
    const [noBpm] = await db()
      .insert(track)
      .values({ workspaceId, title: "Late Rain" })
      .returning({ id: track.id });
    if (!bpm || !noBpm) throw new Error("no track");
    await db()
      .update(campaign)
      .set({ bodyTemplate: "Hi {{nickname}}, {{track}} at {{bpm}} BPM\n{{listen_link}}" })
      .where(eq(campaign.id, campaignId));
    const copyTo = async (trackId: string) => {
      const result = await runCampaignAgain(workspaceId, campaignId, {
        actorUserId: userId,
        formatName: again,
        trackId,
        recipients: "same",
      });
      if (!result.ok) throw new Error(result.error);
      return messagesOf(workspaceId, result.id);
    };
    const copied = await copyTo(bpm.id);
    const bodyOf = (contactId: string) =>
      copied.find((row) => row.contactId === contactId && row.channel === "email")?.body;
    expect(bodyOf(mara)).toContain("Hi DJ Mara, Morning Fog at 124 BPM");
    expect(bodyOf(ines)).toContain("Hi Ines, Morning Fog at 124 BPM");
    // As for a new recipient: no text until the artist fills in the value.
    const empty = await copyTo(noBpm.id);
    expect(empty).toHaveLength(4);
    expect(empty.every((row) => row.subject === null && row.body === null)).toBe(true);
  });

  it("takes as many trips to the database for many people as for a few", async () => {
    const trips = async (extra: number) => {
      const { workspaceId, userId, campaignId } = await sentCampaign();
      const people = await db()
        .insert(contact)
        .values(
          Array.from({ length: extra }, (_, index) => ({
            workspaceId,
            name: `Person ${index}`,
            email: `p${index}@example.com`,
            emailNormalized: `p${index}@example.com`,
          })),
        )
        .returning({ id: contact.id });
      await addRecipientChannels(
        workspaceId,
        campaignId,
        people.map(({ id }) => ({ contactId: id, channel: "email" as const })),
        userId,
      );
      const [other] = await db()
        .insert(track)
        .values({ workspaceId, title: "Morning Fog" })
        .returning({ id: track.id });
      return countQueries(() =>
        runCampaignAgain(workspaceId, campaignId, {
          actorUserId: userId,
          formatName: again,
          trackId: other?.id ?? "",
          recipients: "same",
        }),
      );
    };
    expect(await trips(40)).toBe(await trips(1));
  });

  it("refuses a track that is archived or not in the workspace", async () => {
    const { workspaceId, userId, campaignId, trackId } = await sentCampaign();
    const foreign = await sentCampaign();
    const copy = (id: string) =>
      runCampaignAgain(workspaceId, campaignId, {
        actorUserId: userId,
        formatName: again,
        trackId: id,
        recipients: "same",
      });
    expect(await copy(foreign.trackId)).toEqual({ ok: false, error: "track_unavailable" });
    await db().update(track).set({ archivedAt: new Date() }).where(eq(track.id, trackId));
    expect(await copy(trackId)).toEqual({ ok: false, error: "track_unavailable" });
    expect(await previewCampaignRerun(workspaceId, campaignId)).toMatchObject({
      subjectArchived: true,
    });
    expect(
      await db().select().from(campaign).where(eq(campaign.workspaceId, workspaceId)),
    ).toHaveLength(1);
  });
});
