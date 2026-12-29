import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createContact,
  createFullTree,
  createRelease,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  message,
  reply,
  user,
  workspaceMember,
} from "@/server/db/schema";
import {
  defaultFollowUpAt,
  formatDateTimeLocal,
  latestFollowUpAt,
} from "@/server/domain/follow-ups";
import {
  createDueFollowUpDrafts,
  listWorkspacesWithDueFollowUps,
  setFollowUpSchedule,
} from "./follow-ups";
import { getCampaignReport } from "./campaign-report";
import { approveMessages, listCampaigns } from "./campaigns";
import { recordManualReply, saveDetectedReply } from "./replies";
import { recordOptOut } from "@/server/services/suppression";

const DAY_MS = 24 * 60 * 60 * 1000;
const EIGHT_DAYS_MS = 8 * DAY_MS;

async function prepareSentMessage(
  workspaceId: string,
  tree: Awaited<ReturnType<typeof createFullTree>>,
  options: {
    channel?: "email" | "soundcloud";
    opened?: boolean;
    replied?: boolean;
    sentAt?: Date;
  } = {},
) {
  const sentAt = options.sentAt ?? new Date(Date.now() - EIGHT_DAYS_MS);
  const toAddress = `recipient-${randomUUID()}@example.com`;
  const contactId = await createContact(workspaceId, toAddress);
  const [recipient] = await db()
    .insert(campaignRecipient)
    .values({
      workspaceId,
      campaignId: tree.campaignId,
      contactId,
      channel: options.channel ?? "email",
      displayNameSnapshot: "Avery Example",
    })
    .returning({ id: campaignRecipient.id });
  if (!recipient) throw new Error("follow-up recipient fixture insert failed");
  const [link] = await db()
    .insert(listenLink)
    .values({ workspaceId, campaignRecipientId: recipient.id })
    .returning({ id: listenLink.id });
  if (!link) throw new Error("follow-up link fixture insert failed");
  const [sentMessage] = await db()
    .insert(message)
    .values({
      workspaceId,
      campaignRecipientId: recipient.id,
      channelAccountId: tree.channelAccountId,
      state: "sent",
      sentAt,
      toAddress: options.channel === "soundcloud" ? null : toAddress,
      subject: options.channel === "soundcloud" ? null : "A track for you",
      body: "Initial message",
    })
    .returning({ id: message.id });
  if (!sentMessage) throw new Error("follow-up message fixture insert failed");
  await db()
    .update(listenLink)
    .set({ firstViewedAt: options.opened ? sentAt : null })
    .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, link.id)));
  if (options.replied) {
    await db().insert(reply).values({
      workspaceId,
      messageId: sentMessage.id,
      source: "manual",
      receivedAt: new Date(),
      snippet: "Thanks for sending this.",
    });
  }
  return {
    campaignId: tree.campaignId,
    channelAccountId: tree.channelAccountId,
    contactId,
    linkId: link.id,
    messageId: sentMessage.id,
    recipientId: recipient.id,
    sentAt,
    toAddress,
  };
}

describe("follow-up repository", () => {
  it("creates one unapproved draft for due, unopened, unreplied, contactable messages in scope", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const otherTree = await createFullTree(otherWorkspaceId);
    const eligibleEmail = await prepareSentMessage(workspaceId, tree);
    const eligibleSoundCloud = await prepareSentMessage(workspaceId, tree, {
      channel: "soundcloud",
    });
    const opened = await prepareSentMessage(workspaceId, tree, { opened: true });
    const replied = await prepareSentMessage(workspaceId, tree, { replied: true });
    const optedOut = await prepareSentMessage(workspaceId, tree);
    const other = await prepareSentMessage(otherWorkspaceId, otherTree);

    await db()
      .update(contact)
      .set({ email: "former-fan@example.com", emailNormalized: "former-fan@example.com" })
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, optedOut.contactId)));
    await db()
      .update(message)
      .set({ toAddress: "former-fan@example.com" })
      .where(and(eq(message.workspaceId, workspaceId), eq(message.id, optedOut.messageId)));

    const now = new Date();
    expect(await listWorkspacesWithDueFollowUps(now)).toEqual(
      expect.arrayContaining([workspaceId, otherWorkspaceId]),
    );
    const templates = {
      bodyTemplate: "Hi {{first_name}},\n\n{{listen_link}}",
      subjectPrefix: "Re: ",
      now,
    };
    await expect(createDueFollowUpDrafts(workspaceId, templates)).resolves.toEqual({
      created: 2,
      skipped: { not_contactable: 1, render_failed: 0 },
    });
    await expect(createDueFollowUpDrafts(workspaceId, templates)).resolves.toMatchObject({
      created: 0,
    });
    await expect(createDueFollowUpDrafts(otherWorkspaceId, templates)).resolves.toMatchObject({
      created: 1,
    });

    const drafts = await db()
      .select({
        campaignRecipientId: message.campaignRecipientId,
        kind: message.kind,
        state: message.state,
        toAddress: message.toAddress,
        subject: message.subject,
        body: message.body,
      })
      .from(message)
      .where(
        and(
          eq(message.kind, "follow_up"),
          inArray(message.workspaceId, [workspaceId, otherWorkspaceId]),
        ),
      );
    expect(drafts).toHaveLength(3);
    expect(drafts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          campaignRecipientId: eligibleEmail.recipientId,
          state: "draft",
          toAddress: eligibleEmail.toAddress,
          subject: "Re: A track for you",
          body: "Hi Avery,\n\n{{listen_link}}",
        }),
        expect.objectContaining({
          campaignRecipientId: eligibleSoundCloud.recipientId,
          state: "draft",
          toAddress: null,
          subject: null,
          body: "Hi Avery,\n\n{{listen_link}}",
        }),
        expect.objectContaining({
          campaignRecipientId: other.recipientId,
          state: "draft",
        }),
      ]),
    );
    expect(drafts.map((draft) => draft.campaignRecipientId)).not.toContain(opened.recipientId);
    expect(drafts.map((draft) => draft.campaignRecipientId)).not.toContain(replied.recipientId);
    expect(drafts.map((draft) => draft.campaignRecipientId)).not.toContain(optedOut.recipientId);
    const [campaignSummary] = (await listCampaigns(workspaceId)).campaigns;
    expect(campaignSummary).toMatchObject({
      id: eligibleEmail.campaignId,
      recipients: 6,
      states: { draft: 1, sent: 5 },
    });
    expect((await getCampaignReport(workspaceId, eligibleEmail.campaignId))?.messages).toHaveLength(
      6,
    );
  });

  it("saves the hour on the clock it was picked on, only for eligible messages and scopes by workspace", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const sent = await prepareSentMessage(workspaceId, tree);
    const inBerlin = (localDateTime: string) => ({ localDateTime, timeZone: "Europe/Berlin" });

    const selected = formatDateTimeLocal(defaultFollowUpAt(sent.sentAt), "Europe/Berlin");
    if (!selected) throw new Error("expected valid fixture time zone");
    await expect(
      setFollowUpSchedule(workspaceId, sent.messageId, inBerlin(selected)),
    ).resolves.toEqual({
      ok: true,
    });
    const [saved] = await db()
      .select({ followUpAt: campaignRecipient.followUpAt })
      .from(campaignRecipient)
      .where(eq(campaignRecipient.id, sent.recipientId));
    // Whole minutes: the form has no seconds.
    expect(formatDateTimeLocal(saved!.followUpAt!, "Europe/Berlin")).toBe(selected);
    await expect(
      setFollowUpSchedule(otherWorkspaceId, sent.messageId, inBerlin(selected)),
    ).resolves.toEqual({
      ok: false,
      reason: "not_found",
    });

    const tooSoon = formatDateTimeLocal(
      new Date(defaultFollowUpAt(sent.sentAt).getTime() - 60 * 60 * 1000),
      "Europe/Berlin",
    );
    if (!tooSoon) throw new Error("expected valid fixture time zone");
    await expect(
      setFollowUpSchedule(workspaceId, sent.messageId, inBerlin(tooSoon)),
    ).resolves.toEqual({
      ok: false,
      reason: "too_soon",
    });

    await db()
      .update(listenLink)
      .set({ firstViewedAt: new Date() })
      .where(and(eq(listenLink.workspaceId, workspaceId), eq(listenLink.id, sent.linkId)));
    await expect(
      setFollowUpSchedule(workspaceId, sent.messageId, inBerlin(selected)),
    ).resolves.toEqual({
      ok: false,
      reason: "not_eligible",
    });
  });
});

async function draftFollowUps(workspaceId: string) {
  await createDueFollowUpDrafts(workspaceId, {
    bodyTemplate: "Hi {{first_name}},\n\n{{listen_link}}",
    subjectPrefix: "Re: ",
    now: new Date(),
  });
  const rows = await db()
    .select({
      id: message.id,
      campaignRecipientId: message.campaignRecipientId,
      state: message.state,
    })
    .from(message)
    .where(and(eq(message.workspaceId, workspaceId), eq(message.kind, "follow_up")));
  return new Map(rows.map((row) => [row.campaignRecipientId, row]));
}

async function createArtist(workspaceId: string) {
  const [artist] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `artist-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!artist) throw new Error("user fixture insert failed");
  await db().insert(workspaceMember).values({ workspaceId, userId: artist.id, role: "owner" });
  return artist.id;
}

describe("follow-ups on a release campaign", () => {
  it("are drafted like a track's, for the same person and link", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const releaseId = await createRelease(workspaceId, [
      tree.trackId,
      await createTrack(workspaceId, "Slow Tide"),
    ]);
    const [release] = await db()
      .insert(campaign)
      .values({
        workspaceId,
        releaseId,
        name: "EP promo",
        channelAccountId: tree.channelAccountId,
        linkExpiryDays: 30,
      })
      .returning({ id: campaign.id });
    if (!release) throw new Error("no campaign");
    const sent = await prepareSentMessage(workspaceId, { ...tree, campaignId: release.id });
    await createDueFollowUpDrafts(workspaceId, {
      bodyTemplate: "Hi {{first_name}},\n\n{{listen_link}}",
      subjectPrefix: "Re: ",
      now: new Date(),
    });
    const drafts = await db()
      .select({ state: message.state, subject: message.subject, body: message.body })
      .from(message)
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(message.campaignRecipientId, sent.recipientId),
          eq(message.kind, "follow_up"),
        ),
      );
    expect(drafts).toEqual([
      { state: "draft", subject: "Re: A track for you", body: "Hi Avery,\n\n{{listen_link}}" },
    ]);
  });
});

describe("follow-up cut-off", () => {
  it("drafts nothing for messages sent more than thirty days ago", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const now = new Date();
    const old = await prepareSentMessage(workspaceId, tree, {
      sentAt: new Date(now.getTime() - 31 * DAY_MS),
    });
    const recent = await prepareSentMessage(workspaceId, tree, {
      sentAt: new Date(now.getTime() - 29 * DAY_MS),
    });
    const drafts = await draftFollowUps(workspaceId);
    expect([...drafts.keys()]).toEqual([recent.recipientId]);
    expect(drafts.has(old.recipientId)).toBe(false);
    await expect(
      setFollowUpSchedule(
        workspaceId,
        old.messageId,
        { localDateTime: "2099-01-01T10:00", timeZone: "UTC" },
        now,
      ),
    ).resolves.toEqual({ ok: false, reason: "not_eligible" });
  });

  it("refuses a schedule later than thirty days after sending", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const sent = await prepareSentMessage(workspaceId, tree);
    const latest = latestFollowUpAt(sent.sentAt);
    const atLatest = formatDateTimeLocal(latest, "UTC");
    const afterLatest = formatDateTimeLocal(new Date(latest.getTime() + 60_000), "UTC");
    if (!atLatest || !afterLatest) throw new Error("expected valid fixture time zone");
    await expect(
      setFollowUpSchedule(workspaceId, sent.messageId, {
        localDateTime: afterLatest,
        timeZone: "UTC",
      }),
    ).resolves.toEqual({
      ok: false,
      reason: "too_late",
    });
    await expect(
      setFollowUpSchedule(workspaceId, sent.messageId, {
        localDateTime: atLatest,
        timeZone: "UTC",
      }),
    ).resolves.toEqual({
      ok: true,
    });
  });
});

describe("follow-up candidates", () => {
  const templates = (batchSize?: number) => ({
    bodyTemplate: "Hi {{first_name}},\n\n{{listen_link}}",
    subjectPrefix: "Re: ",
    now: new Date(),
    ...(batchSize === undefined ? {} : { batchSize }),
  });
  const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

  it("skips a name that cannot be rendered and still drafts the others", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const broken = await prepareSentMessage(workspaceId, tree, { sentAt: daysAgo(10) });
    const fine = await prepareSentMessage(workspaceId, tree, { sentAt: daysAgo(9) });
    await db()
      .update(contact)
      .set({ name: "{Avery} Example" })
      .where(eq(contact.id, broken.contactId));

    await expect(createDueFollowUpDrafts(workspaceId, templates())).resolves.toEqual({
      created: 1,
      skipped: { not_contactable: 0, render_failed: 1 },
    });
    expect([...(await draftFollowUps(workspaceId)).keys()]).toEqual([fine.recipientId]);
  });

  it("leaves out revoked links and archived or do-not-contact contacts in SQL", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const revoked = await prepareSentMessage(workspaceId, tree);
    const archived = await prepareSentMessage(workspaceId, tree);
    const flagged = await prepareSentMessage(workspaceId, tree);
    await db()
      .update(listenLink)
      .set({ revokedAt: new Date() })
      .where(eq(listenLink.id, revoked.linkId));
    await db()
      .update(contact)
      .set({ archivedAt: new Date() })
      .where(eq(contact.id, archived.contactId));
    await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, flagged.contactId));

    expect(await listWorkspacesWithDueFollowUps(new Date())).not.toContain(workspaceId);
    await expect(createDueFollowUpDrafts(workspaceId, templates())).resolves.toEqual({
      created: 0,
      skipped: { not_contactable: 0, render_failed: 0 },
    });
  });

  it("reads past opted-out recipients, so they never crowd out the rest", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const optedOut = [
      await prepareSentMessage(workspaceId, tree, { sentAt: daysAgo(12) }),
      await prepareSentMessage(workspaceId, tree, { sentAt: daysAgo(11) }),
    ];
    for (const { contactId } of optedOut) {
      await recordOptOut(workspaceId, contactId, {
        source: "unsubscribe_link",
        actor: { kind: "recipient" },
      });
    }
    const waiting = await prepareSentMessage(workspaceId, tree, { sentAt: daysAgo(10) });

    await expect(createDueFollowUpDrafts(workspaceId, templates(1))).resolves.toEqual({
      created: 1,
      skipped: { not_contactable: 2, render_failed: 0 },
    });
    expect([...(await draftFollowUps(workspaceId)).keys()]).toEqual([waiting.recipientId]);
  });
});

describe("stale follow-up drafts", () => {
  it("drop when the recipient replies, by hand or detected in the inbox", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const manual = await prepareSentMessage(workspaceId, tree);
    const detected = await prepareSentMessage(workspaceId, tree);
    const quiet = await prepareSentMessage(workspaceId, tree);
    expect((await draftFollowUps(workspaceId)).size).toBe(3);

    expect(await recordManualReply(workspaceId, manual.messageId)).toBe(true);
    expect(
      await saveDetectedReply(workspaceId, {
        messageId: detected.messageId,
        receivedAt: new Date(),
        snippet: null,
        replyMessageId: `<reply-${randomUUID()}@example.com>`,
        imapUid: 7,
      }),
    ).toBe(true);

    const left = await draftFollowUps(workspaceId);
    expect([...left.keys()]).toEqual([quiet.recipientId]);
  });

  it("are approved one by one, and only while the recipient is still silent", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const userId = await createArtist(workspaceId);
    const first = await prepareSentMessage(workspaceId, tree);
    const opened = await prepareSentMessage(workspaceId, tree);
    const revoked = await prepareSentMessage(workspaceId, tree);
    const drafts = await draftFollowUps(workspaceId);
    const idOf = (recipientId: string) => drafts.get(recipientId)?.id ?? "";

    // "Approve all" and any batch leave follow-ups alone.
    expect(await approveMessages(workspaceId, tree.campaignId, null, userId)).toEqual({
      approved: 0,
    });
    expect(
      await approveMessages(
        workspaceId,
        tree.campaignId,
        [idOf(first.recipientId), idOf(opened.recipientId)],
        userId,
      ),
    ).toEqual({ approved: 0 });

    // Seen or turned off since drafting: approval refuses it.
    await db()
      .update(listenLink)
      .set({ firstViewedAt: new Date() })
      .where(eq(listenLink.id, opened.linkId));
    await db()
      .update(listenLink)
      .set({ revokedAt: new Date() })
      .where(eq(listenLink.id, revoked.linkId));
    for (const stale of [opened, revoked]) {
      expect(
        await approveMessages(workspaceId, tree.campaignId, [idOf(stale.recipientId)], userId),
      ).toEqual({ approved: 0 });
    }

    expect(
      await approveMessages(workspaceId, tree.campaignId, [idOf(first.recipientId)], userId),
    ).toEqual({ approved: 1 });
    const states = await draftFollowUps(workspaceId);
    expect(states.get(first.recipientId)?.state).toBe("queued");
    expect(states.get(opened.recipientId)?.state).toBe("draft");
    expect(states.get(revoked.recipientId)?.state).toBe("draft");
  });
});
