import { and, eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createChannelAccount } from "@tests/integration/fixtures";
import { createListenFixture } from "@tests/integration/listening-fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenLink,
  message,
  reply,
  track,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import { markReleased } from "@/server/repositories/release-day";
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
    expect(await undoReleaseDay(workspaceId, trackId)).toBe(true);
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
    await undoReleaseDay(workspaceId, trackId);
    await switchDueReleases(new Date("2026-12-24T12:00:00Z"));
    expect(await getTrack(workspaceId, trackId)).toMatchObject({ status: "unreleased" });
  });
});
