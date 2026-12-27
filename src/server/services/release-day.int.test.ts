import { and, eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createChannelAccount } from "@tests/integration/fixtures";
import { createListenFixture, createReleaseFixture } from "@tests/integration/listening-fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenLink,
  listenLinkTrack,
  message,
  messageTransition,
  reply,
  track,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import { issueAssistedCopy, markAssistedSent } from "@/server/repositories/assisted-queue";
import {
  approveMessages,
  listReceivedTrack,
  saveMessageText,
} from "@/server/repositories/campaigns";
import {
  clearReleaseDay,
  holdThanksForRelease,
  lockTrackRelease,
  markReleased,
} from "@/server/repositories/release-day";
import { storeListenToken } from "@/server/repositories/listen-links";
import { claimNextEmail, ensureListenLink } from "@/server/repositories/sending";
import { generateListenToken } from "@/server/crypto/tokens";
import { getTrack, updateTrack } from "@/server/repositories/tracks";
import { getReleaseDay, saveReleaseDay, switchDueReleases, undoReleaseDay } from "./release-day";
import { recordOptOut } from "./suppression";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const BEATPORT = "https://www.beatport.com/track/night-drive/1";
const SMART = "https://example.com/night-drive";
const TODAY = new Date("2026-12-22T12:00:00Z");
const LINKS = [
  { url: BEATPORT, label: null },
  { url: SMART, label: "Everywhere" },
];

/**
 * A track sent to six people on one campaign. Played, answered and replied
 * are supporters; one supporter opted out, one is do-not-contact, and one
 * only opened the page.
 */
async function promoted(timeZone = "Europe/Berlin") {
  const first = await createListenFixture({ contactName: "Mara Played" });
  const { workspaceId, trackId, campaignId } = first;
  await db().update(workspace).set({ timezone: timeZone }).where(eq(workspace.id, workspaceId));
  const userId = await createUser();
  await db().insert(workspaceMember).values({ workspaceId, userId, role: "owner" });
  const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
  await db()
    .update(campaign)
    .set({ channelAccountId: accountId })
    .where(eq(campaign.id, campaignId));
  const another = (contactName: string) =>
    createListenFixture({ workspaceId, contactName, reuse: { trackId, campaignId } });
  const answered = await another("Ines Answered");
  const replied = await another("Quinn Replied");
  const optedOut = await another("Olive Optedout");
  const blocked = await another("Dana Donotcontact");
  const opened = await another("Owen Opened");

  await db()
    .update(listenLink)
    .set({ plays: 1 })
    .where(inArray(listenLink.id, [first.linkId, optedOut.linkId, blocked.linkId]));
  await db()
    .update(listenLink)
    .set({ sessions: 1, firstViewedAt: TODAY })
    .where(eq(listenLink.id, opened.linkId));
  await db()
    .insert(feedback)
    .values({ workspaceId, listenLinkId: answered.linkId, rating: 5, comment: "Big tune" });
  const [sent] = await db()
    .insert(message)
    .values({
      workspaceId,
      campaignRecipientId: replied.recipientId,
      toAddress: "quinn@example.com",
      state: "sent",
      sentAt: TODAY,
    })
    .returning({ id: message.id });
  if (!sent) throw new Error("no message");
  await db()
    .insert(reply)
    .values({ workspaceId, messageId: sent.id, source: "manual", receivedAt: TODAY });
  await recordOptOut(workspaceId, optedOut.contactId, {
    source: "manual",
    actor: { kind: "user", userId },
  });
  await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, blocked.contactId));

  return {
    workspaceId,
    trackId,
    userId,
    accountId,
    played: { contactId: first.contactId, recipientId: first.recipientId },
    supporters: [first.contactId, answered.contactId, replied.contactId],
    excluded: [optedOut.contactId, blocked.contactId, opened.contactId],
  };
}

async function thanksCampaigns(workspaceId: string, trackId: string) {
  return db()
    .select()
    .from(campaign)
    .where(
      and(
        eq(campaign.workspaceId, workspaceId),
        eq(campaign.trackId, trackId),
        eq(campaign.releaseThanks, true),
      ),
    );
}

async function draftOf(workspaceId: string, campaignId: string) {
  return db()
    .select({
      id: message.id,
      contactId: campaignRecipient.contactId,
      channel: campaignRecipient.channel,
      state: message.state,
      subject: message.subject,
      body: message.body,
      approvedAt: message.approvedAt,
      queuedAt: message.queuedAt,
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

describe("saveReleaseDay", () => {
  it("puts a track out today and prepares one thank-you draft for its supporters", async () => {
    const { workspaceId, trackId, userId, supporters, excluded } = await promoted();
    const saved = await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-22", links: LINKS },
      userId,
      TODAY,
    );
    expect(saved).toMatchObject({ ok: true, out: true });

    const stored = await getTrack(workspaceId, trackId);
    expect(stored).toMatchObject({ status: "released", releaseDate: "2026-12-22" });
    expect(stored?.releasedAt).toEqual(TODAY);

    const [thanks, ...more] = await thanksCampaigns(workspaceId, trackId);
    expect(more).toHaveLength(0);
    expect(thanks).toMatchObject({
      name: "It's out: Night Drive (Extended Mix)",
      status: "draft",
      deliverInMorning: true,
      subjectTemplate: "It's out: {{track}}",
      bodyTemplate:
        "Hi {{first_name}}, thanks for supporting {{track}} early. It's out today: {{listen_link}}",
    });
    if (!saved.ok || !thanks) throw new Error("no draft");
    expect(saved.thanksCampaignId).toBe(thanks.id);
    // They all got the track before, and that is no reason to warn here.
    expect((await listReceivedTrack(workspaceId, thanks.id)).size).toBe(0);

    const drafts = await draftOf(workspaceId, thanks.id);
    expect(drafts.map((row) => row.contactId).sort()).toEqual([...supporters].sort());
    for (const excludedId of excluded) {
      expect(drafts.map((row) => row.contactId)).not.toContain(excludedId);
    }
    // Nothing is sent without approval: every message waits as a draft.
    for (const draft of drafts) {
      expect(draft).toMatchObject({ state: "draft", approvedAt: null, queuedAt: null });
    }
    const mara = drafts.find((row) => row.contactId === supporters[0]);
    expect(mara?.subject).toBe("It's out: Night Drive (Extended Mix)");
    expect(mara?.body).toContain(
      "Hi Mara, thanks for supporting Night Drive (Extended Mix) early.",
    );
    expect(mara?.body).toContain("{{listen_link}}");

    const view = await getReleaseDay(workspaceId, trackId);
    expect(view?.links).toEqual([
      { position: 1, url: BEATPORT, label: null },
      { position: 2, url: SMART, label: "Everywhere" },
    ]);
    expect(view?.thanksCampaign).toEqual({ id: thanks.id, status: "draft" });
  });

  it("thanks the people who supported the track on a release, and only them", async () => {
    // An EP of two tracks; Slow Tide comes out. Opted-out people stay out.
    const ep = await createReleaseFixture({
      titles: ["Night Drive", "Slow Tide"],
      contactName: "Mara Played",
    });
    const { workspaceId, releaseId, campaignId, trackIds } = ep;
    const [nightDrive = "", slowTide = ""] = trackIds;
    const userId = await createUser();
    await db().insert(workspaceMember).values({ workspaceId, userId, role: "owner" });
    const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
    await db()
      .update(campaign)
      .set({ channelAccountId: accountId })
      .where(eq(campaign.id, campaignId));
    const another = (contactName: string) =>
      createListenFixture({
        workspaceId,
        contactName,
        releaseId,
        reuse: { trackId: nightDrive, campaignId },
      });
    const answered = await another("Ines Answered");
    const favourite = await another("Quinn Favourite");
    const otherTrack = await another("Owen Other Track");
    const optedOut = await another("Olive Optedout");
    const onTrack = (
      linkId: string,
      trackId: string,
      values: { plays?: number; willPlay?: "maybe" },
    ) =>
      db()
        .insert(listenLinkTrack)
        .values({ workspaceId, listenLinkId: linkId, trackId, ...values });
    await onTrack(ep.linkId, slowTide, { plays: 1 });
    await onTrack(answered.linkId, slowTide, { willPlay: "maybe" });
    await db().insert(feedback).values({
      workspaceId,
      listenLinkId: favourite.linkId,
      rating: 4,
      favoriteTrackId: slowTide,
    });
    await onTrack(otherTrack.linkId, nightDrive, { plays: 2 });
    await onTrack(optedOut.linkId, slowTide, { plays: 1 });
    await recordOptOut(workspaceId, optedOut.contactId, {
      source: "manual",
      actor: { kind: "user", userId },
    });
    // A reply and a rating on a release are about the whole release.
    const replied = await another("Rhea Replied");
    const [sent] = await db()
      .insert(message)
      .values({
        workspaceId,
        campaignRecipientId: replied.recipientId,
        toAddress: "rhea@example.com",
        state: "sent",
        sentAt: TODAY,
      })
      .returning({ id: message.id });
    if (!sent) throw new Error("no message");
    await db()
      .insert(reply)
      .values({ workspaceId, messageId: sent.id, source: "manual", receivedAt: TODAY });
    const rated = await another("Rory Rated");
    await db()
      .insert(feedback)
      .values({ workspaceId, listenLinkId: rated.linkId, rating: 5, comment: "Big EP" });
    const blocked = await another("Dana Donotcontact");
    await onTrack(blocked.linkId, slowTide, { plays: 1 });
    await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, blocked.contactId));
    // Bea played Slow Tide on the EP and on its own campaign: one thank-you.
    const both = await another("Bea Both");
    await onTrack(both.linkId, slowTide, { plays: 1 });
    const single = await createListenFixture({
      workspaceId,
      reuse: { trackId: slowTide, contactId: both.contactId },
    });
    await db().update(listenLink).set({ plays: 1 }).where(eq(listenLink.id, single.linkId));

    const saved = await saveReleaseDay(
      workspaceId,
      slowTide,
      { releaseDate: "2026-12-22", links: LINKS },
      userId,
      TODAY,
    );
    if (!saved.ok || saved.thanksCampaignId === null) throw new Error("no thank-you drafted");
    const [thanks] = await thanksCampaigns(workspaceId, slowTide);
    // The mail account is the one the release's campaign used.
    expect(thanks?.channelAccountId).toBe(accountId);
    const drafts = await draftOf(workspaceId, saved.thanksCampaignId);
    expect(drafts.map((row) => row.contactId).sort()).toEqual(
      [ep.contactId, answered.contactId, favourite.contactId, both.contactId].sort(),
    );
    expect(drafts[0]?.body).toContain("thanks for supporting Slow Tide (Extended Mix) early.");
  });

  it("sets a future date ahead without changing any page or drafting", async () => {
    const { workspaceId, trackId, userId } = await promoted();
    const saved = await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-24", links: LINKS },
      userId,
      TODAY,
    );
    expect(saved).toEqual({ ok: true, out: false, thanksCampaignId: null });
    const stored = await getTrack(workspaceId, trackId);
    expect(stored).toMatchObject({ status: "scheduled", releasedAt: null });
    expect(stored?.releaseDaySetAt).toEqual(TODAY);
    expect(await thanksCampaigns(workspaceId, trackId)).toHaveLength(0);
  });

  it("moving the date ahead again after release restores the private pages", async () => {
    const { workspaceId, trackId, userId } = await promoted();
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-22", links: LINKS },
      userId,
      TODAY,
    );
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-30", links: LINKS },
      userId,
      TODAY,
    );
    expect(await getTrack(workspaceId, trackId)).toMatchObject({
      status: "scheduled",
      releasedAt: null,
    });
  });

  it("replaces the links in their new order", async () => {
    const { workspaceId, trackId, userId } = await promoted();
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-24", links: LINKS },
      userId,
      TODAY,
    );
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-24", links: [{ url: SMART, label: null }] },
      userId,
      TODAY,
    );
    expect((await getReleaseDay(workspaceId, trackId))?.links).toEqual([
      { position: 1, url: SMART, label: null },
    ]);
  });

  it("refuses a track of another workspace", async () => {
    const mine = await promoted();
    const other = await promoted();
    expect(
      await saveReleaseDay(
        mine.workspaceId,
        other.trackId,
        { releaseDate: "2026-12-22", links: LINKS },
        mine.userId,
        TODAY,
      ),
    ).toEqual({ ok: false });
  });
});

describe("undoReleaseDay", () => {
  it("restores the private pages and keeps the links and the draft", async () => {
    const { workspaceId, trackId, userId } = await promoted();
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-22", links: LINKS },
      userId,
      TODAY,
    );
    expect(await undoReleaseDay(workspaceId, trackId, userId)).toBe(true);
    const stored = await getTrack(workspaceId, trackId);
    expect(stored).toMatchObject({ status: "unreleased", releasedAt: null, releaseDaySetAt: null });
    expect((await getReleaseDay(workspaceId, trackId))?.links).toHaveLength(2);
    expect(await thanksCampaigns(workspaceId, trackId)).toHaveLength(1);

    // Setting it again never prepares a second thank-you note.
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-22", links: LINKS },
      userId,
      TODAY,
    );
    expect(await thanksCampaigns(workspaceId, trackId)).toHaveLength(1);
  });
});

describe("updateTrack while release day is set", () => {
  it("keeps the status and date that release day set", async () => {
    const { workspaceId, trackId, userId } = await promoted();
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-22", links: LINKS },
      userId,
      TODAY,
    );
    await updateTrack(workspaceId, trackId, {
      title: "Night Drive",
      status: "unreleased",
      releaseDate: "2027-01-10",
    });
    expect(await getTrack(workspaceId, trackId)).toMatchObject({
      status: "released",
      releaseDate: "2026-12-22",
    });
  });
});

describe("switchDueReleases", () => {
  // Midnight of 23 December in Berlin.
  const midnight = new Date("2026-12-22T23:00:00Z");

  it("turns a scheduled track out once, at the start of its day in the artist's zone", async () => {
    const { workspaceId, trackId, userId, supporters } = await promoted("Europe/Berlin");
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-23", links: LINKS },
      userId,
      TODAY,
    );

    await switchDueReleases(new Date(midnight.getTime() - 60_000));
    expect(await getTrack(workspaceId, trackId)).toMatchObject({ status: "scheduled" });

    await switchDueReleases(midnight);
    const stored = await getTrack(workspaceId, trackId);
    expect(stored).toMatchObject({ status: "released" });
    expect(stored?.releasedAt).toEqual(midnight);
    const [thanks] = await thanksCampaigns(workspaceId, trackId);
    if (!thanks) throw new Error("no draft");
    expect(thanks.createdBy).toBeNull();
    const drafts = await draftOf(workspaceId, thanks.id);
    expect(drafts.map((row) => row.contactId).sort()).toEqual([...supporters].sort());
    expect(drafts.every((row) => row.state === "draft")).toBe(true);

    await switchDueReleases(new Date(midnight.getTime() + 5 * 60_000));
    expect(await thanksCampaigns(workspaceId, trackId)).toHaveLength(1);
    expect((await getTrack(workspaceId, trackId))?.releasedAt).toEqual(midnight);
  });

  it("never switches a track scheduled without release day", async () => {
    const { workspaceId, trackId } = await promoted();
    await db()
      .update(track)
      .set({ status: "scheduled", releaseDate: "2026-12-23" })
      .where(eq(track.id, trackId));
    await switchDueReleases(new Date("2026-12-24T12:00:00Z"));
    expect(await getTrack(workspaceId, trackId)).toMatchObject({
      status: "scheduled",
      releasedAt: null,
    });
    expect(await thanksCampaigns(workspaceId, trackId)).toHaveLength(0);
  });

  it("does not switch a track whose date moved ahead after the sweep listed it", async () => {
    const { workspaceId, trackId, userId } = await promoted();
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-30", links: LINKS },
      userId,
      TODAY,
    );
    // The sweep read 23 December as due; the artist then moved the day to the 30th.
    const released = await db().transaction((tx) =>
      markReleased(tx, workspaceId, trackId, midnight, "2026-12-23"),
    );
    expect(released).toBeNull();
    expect(await getTrack(workspaceId, trackId)).toMatchObject({
      status: "scheduled",
      releasedAt: null,
    });
  });

  it("leaves a track that was undone before its day", async () => {
    const { workspaceId, trackId, userId } = await promoted();
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-23", links: LINKS },
      userId,
      TODAY,
    );
    await undoReleaseDay(workspaceId, trackId, userId);
    await switchDueReleases(new Date("2026-12-24T12:00:00Z"));
    expect(await getTrack(workspaceId, trackId)).toMatchObject({ status: "unreleased" });
  });
});

describe("the thank-you while its track is not out", () => {
  const LATER = new Date(TODAY.getTime() + 24 * 60 * 60 * 1000);

  async function released(
    setup?: (fixture: Awaited<ReturnType<typeof promoted>>) => Promise<void>,
  ) {
    const fixture = await promoted();
    await setup?.(fixture);
    const saved = await saveReleaseDay(
      fixture.workspaceId,
      fixture.trackId,
      { releaseDate: "2026-12-22", links: LINKS },
      fixture.userId,
      TODAY,
    );
    if (!saved.ok || !saved.thanksCampaignId) throw new Error("no draft");
    return { ...fixture, thanksId: saved.thanksCampaignId };
  }

  /** What Not out yet does to the track alone: a race the message changes missed. */
  async function trackNoLongerOut(trackId: string) {
    await db()
      .update(track)
      .set({ releasedAt: null, releaseDaySetAt: null, status: "unreleased" })
      .where(eq(track.id, trackId));
  }

  it("cannot be approved after Not out yet, and can once the track is out again, edits kept", async () => {
    const { workspaceId, trackId, userId, thanksId, played } = await released();
    const mara = (await draftOf(workspaceId, thanksId)).find(
      (row) => row.contactId === played.contactId,
    );
    if (!mara) throw new Error("no draft for Mara");
    const edited = "Hi Mara, you played it first. It's out now: {{listen_link}}";
    expect(
      await saveMessageText(workspaceId, mara.id, { subject: "It's out", body: edited }),
    ).toEqual({ ok: true });

    await undoReleaseDay(workspaceId, trackId, userId);
    expect(await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY })).toEqual({
      approved: 0,
    });
    expect(await approveMessages(workspaceId, thanksId, [mara.id], userId)).toEqual({
      approved: 0,
    });
    expect((await draftOf(workspaceId, thanksId)).every((row) => row.state === "draft")).toBe(true);

    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-22", links: LINKS },
      userId,
      TODAY,
    );
    expect(await thanksCampaigns(workspaceId, trackId)).toHaveLength(1);
    expect(await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY })).toEqual({
      approved: 3,
    });
    const after = await draftOf(workspaceId, thanksId);
    expect(after.every((row) => row.state === "queued")).toBe(true);
    expect(after.find((row) => row.id === mara.id)).toMatchObject({
      subject: "It's out",
      body: edited,
    });
  });

  it("moves approved messages back to draft on Not out yet, so the send job has nothing", async () => {
    const { workspaceId, trackId, userId, thanksId, accountId } = await released();
    expect(await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY })).toEqual({
      approved: 3,
    });

    await undoReleaseDay(workspaceId, trackId, userId);
    const drafts = await draftOf(workspaceId, thanksId);
    for (const draft of drafts) {
      expect(draft).toMatchObject({ state: "draft", approvedAt: null, queuedAt: null });
    }
    const held = await db()
      .select({
        from: messageTransition.fromState,
        to: messageTransition.toState,
        actor: messageTransition.actorKind,
        actorUserId: messageTransition.actorUserId,
        reason: messageTransition.reason,
      })
      .from(messageTransition)
      .where(
        and(
          eq(messageTransition.workspaceId, workspaceId),
          eq(messageTransition.reason, "track_not_out"),
        ),
      );
    expect(held).toHaveLength(3);
    for (const row of held) {
      expect(row).toEqual({
        from: "queued",
        to: "draft",
        actor: "user",
        actorUserId: userId,
        reason: "track_not_out",
      });
    }
    expect(await claimNextEmail(workspaceId, accountId, { now: LATER })).toEqual({
      kind: "idle",
    });
  });

  it("holds back in the send job a message approved in a race with Not out yet", async () => {
    const { workspaceId, trackId, userId, thanksId, accountId } = await released();
    await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY });
    await trackNoLongerOut(trackId);

    const results = [];
    for (let attempt = 0; attempt < 4; attempt++) {
      results.push((await claimNextEmail(workspaceId, accountId, { now: LATER })).kind);
    }
    expect(results).toEqual(["skipped", "skipped", "skipped", "idle"]);
    expect((await draftOf(workspaceId, thanksId)).every((row) => row.state === "draft")).toBe(true);
  });

  it("moves approved messages back to draft when the date moves ahead", async () => {
    const { workspaceId, trackId, userId, thanksId } = await released();
    await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY });
    await saveReleaseDay(
      workspaceId,
      trackId,
      { releaseDate: "2026-12-30", links: LINKS },
      userId,
      TODAY,
    );
    expect((await draftOf(workspaceId, thanksId)).every((row) => row.state === "draft")).toBe(true);
  });

  /** Mara's support came by SoundCloud, so her thank-you goes there, by hand. */
  const onSoundCloud = async ({
    played,
  }: {
    played: { contactId: string; recipientId: string };
  }) => {
    await db()
      .update(contact)
      .set({
        soundcloudUrl: "https://soundcloud.com/mara-played",
        soundcloudUrlNormalized: "https://soundcloud.com/mara-played",
      })
      .where(eq(contact.id, played.contactId));
    await db()
      .update(campaignRecipient)
      .set({ channel: "soundcloud" })
      .where(eq(campaignRecipient.id, played.recipientId));
  };

  async function maraOf(workspaceId: string, thanksId: string, contactId: string) {
    const row = (await draftOf(workspaceId, thanksId)).find(
      (draft) => draft.contactId === contactId,
    );
    if (!row || row.channel !== "soundcloud") throw new Error("no SoundCloud message");
    return row;
  }

  describe("on SoundCloud", () => {
    it("refuses a copy in a race with Not out yet and moves the message back to draft", async () => {
      const { workspaceId, trackId, userId, thanksId, played } = await released(onSoundCloud);
      await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY });
      const mara = await maraOf(workspaceId, thanksId, played.contactId);
      expect(mara.state).toBe("awaiting_manual");
      await trackNoLongerOut(trackId);

      expect(await issueAssistedCopy(workspaceId, mara.id, LATER)).toEqual({
        ok: false,
        error: "track_not_out",
      });
      expect((await maraOf(workspaceId, thanksId, played.contactId)).state).toBe("draft");
    });

    it("keeps a message already copied, so it can still be marked as sent, but never copied again", async () => {
      const { workspaceId, trackId, userId, thanksId, played } = await released(onSoundCloud);
      await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY });
      const mara = await maraOf(workspaceId, thanksId, played.contactId);
      expect(await issueAssistedCopy(workspaceId, mara.id, TODAY)).toMatchObject({ ok: true });

      await undoReleaseDay(workspaceId, trackId, userId);
      expect((await maraOf(workspaceId, thanksId, played.contactId)).state).toBe("awaiting_manual");
      expect(await issueAssistedCopy(workspaceId, mara.id, LATER)).toEqual({
        ok: false,
        error: "track_not_out",
      });
      expect((await maraOf(workspaceId, thanksId, played.contactId)).state).toBe("awaiting_manual");
      expect(await markAssistedSent(workspaceId, mara.id, userId, LATER)).toEqual({ ok: true });
    });
  });

  describe("with Not out yet running at the same moment", () => {
    /**
     * Not out yet, open and not committed yet, as when another request
     * presses it at the same moment. `holdMessages: false` is an undo whose
     * message step missed one, as in a race with an approval.
     */
    function notOutYetRunning(
      fixture: { workspaceId: string; trackId: string; userId: string },
      options: { holdMessages: boolean },
    ) {
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started = () => {};
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      const done = db().transaction(async (tx) => {
        await clearReleaseDay(fixture.workspaceId, fixture.trackId, tx);
        if (options.holdMessages) {
          await holdThanksForRelease(tx, fixture.workspaceId, fixture.trackId, fixture.userId);
        }
        started();
        await gate;
      });
      return {
        ready,
        commit: async () => {
          release();
          await done;
        },
      };
    }

    const stillWaiting = async (promise: Promise<unknown>) =>
      Promise.race([
        promise.then(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 300)),
      ]);

    it("makes a copy wait for it, then refuses the copy", async () => {
      const fixture = await released(onSoundCloud);
      const { workspaceId, userId, thanksId, played } = fixture;
      await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY });
      const mara = await maraOf(workspaceId, thanksId, played.contactId);
      expect(await issueAssistedCopy(workspaceId, mara.id, TODAY)).toMatchObject({ ok: true });

      const undo = notOutYetRunning(fixture, { holdMessages: true });
      await undo.ready;
      const copy = issueAssistedCopy(workspaceId, mara.id, LATER);
      expect(await stillWaiting(copy)).toBe(true);
      await undo.commit();
      expect(await copy).toEqual({ ok: false, error: "track_not_out" });
      expect((await maraOf(workspaceId, thanksId, played.contactId)).state).toBe("awaiting_manual");
    });

    it("makes the send job try again later, then hold the message back", async () => {
      const fixture = await released();
      const { workspaceId, userId, thanksId, accountId } = fixture;
      await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY });

      const undo = notOutYetRunning(fixture, { holdMessages: false });
      await undo.ready;
      expect(await claimNextEmail(workspaceId, accountId, { now: LATER })).toEqual({
        kind: "busy",
      });
      await undo.commit();
      expect(await claimNextEmail(workspaceId, accountId, { now: LATER })).toEqual({
        kind: "skipped",
      });
      const states = (await draftOf(workspaceId, thanksId)).map((row) => row.state).sort();
      expect(states).toEqual(["draft", "queued", "queued"]);
    });

    it("waits for a copy that started first, and keeps the copied message", async () => {
      const fixture = await released(onSoundCloud);
      const { workspaceId, trackId, userId, thanksId, played } = fixture;
      await approveMessages(workspaceId, thanksId, null, userId, { now: TODAY });
      const mara = await maraOf(workspaceId, thanksId, played.contactId);
      const [row] = await db()
        .select({ recipientId: message.campaignRecipientId })
        .from(message)
        .where(eq(message.id, mara.id));
      if (!row) throw new Error("no message");

      // The copy step, as issueAssistedCopy runs it: the track first, then the token.
      let finishCopy = () => {};
      const copyMayFinish = new Promise<void>((resolve) => {
        finishCopy = resolve;
      });
      let trackLocked = () => {};
      const locked = new Promise<void>((resolve) => {
        trackLocked = resolve;
      });
      const copy = db().transaction(async (tx) => {
        expect(await lockTrackRelease(tx, workspaceId, trackId)).toEqual({
          releasedAt: TODAY,
        });
        trackLocked();
        await copyMayFinish;
        const linkId = await ensureListenLink(tx, workspaceId, row.recipientId, {
          allowDownload: false,
        });
        const issued = generateListenToken();
        await storeListenToken(
          workspaceId,
          linkId,
          { hash: issued.hash, issuedAt: LATER, messageId: mara.id },
          tx,
        );
      });
      await locked;
      const undo = undoReleaseDay(workspaceId, trackId, userId);
      expect(await stillWaiting(undo)).toBe(true);
      finishCopy();
      await copy;
      expect(await undo).toBe(true);
      expect((await maraOf(workspaceId, thanksId, played.contactId)).state).toBe("awaiting_manual");
    });

    describe("lockTrackRelease with skipLocked", () => {
      it("says locked only for a track that exists and is being changed", async () => {
        const fixture = await released();
        const undo = notOutYetRunning(fixture, { holdMessages: false });
        await undo.ready;
        expect(
          await db().transaction((tx) =>
            lockTrackRelease(tx, fixture.workspaceId, fixture.trackId, { skipLocked: true }),
          ),
        ).toBe("locked");
        await undo.commit();
      });

      it("reads a missing track as not out, so the send job holds the message back", async () => {
        const fixture = await released();
        expect(
          await db().transaction((tx) =>
            lockTrackRelease(tx, fixture.workspaceId, crypto.randomUUID(), { skipLocked: true }),
          ),
        ).toEqual({ releasedAt: null });
      });
    });
  });
});
