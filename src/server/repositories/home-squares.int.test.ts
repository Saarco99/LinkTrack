import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createContact,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  feedback,
  listenEvent,
  listenLink,
  listenSession,
  memberPreference,
  message,
  reply,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { homePeriodRange, type HomeRange } from "@/server/domain/home-squares";
import { countActivity, type ActivitySquareKey } from "./home";
import { getHomeSquaresChoice, saveHomePeriod, saveHomeSquares } from "./member-preferences";

const ALL: HomeRange = { from: null, before: null };
const november = new Date("2026-11-10T12:00:00.000Z");
const december = new Date("2026-12-10T12:00:00.000Z");
const fromDecember: HomeRange = { from: new Date("2026-12-01T00:00:00.000Z"), before: null };
const onlyNovember: HomeRange = {
  from: new Date("2026-11-01T00:00:00.000Z"),
  before: new Date("2026-12-01T00:00:00.000Z"),
};
const KEYS: ActivitySquareKey[] = ["sent", "opened", "played", "feedback", "replied", "downloaded"];

function only<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) throw new Error("fixture insert returned no row");
  return row;
}

async function counts(workspaceId: string, range: HomeRange, isSample = false) {
  const values = await Promise.all(
    KEYS.map((key) => countActivity(workspaceId, key, range, isSample)),
  );
  return Object.fromEntries(KEYS.map((key, index) => [key, values[index]]));
}

async function createCampaign(workspaceId: string, isSample = false): Promise<string> {
  const trackId = await createTrack(workspaceId);
  const channelAccountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
  const values = { workspaceId, trackId, channelAccountId, name: "Promo", linkExpiryDays: 30 };
  return only(
    await db()
      .insert(campaign)
      .values({ ...values, isSample })
      .returning({ id: campaign.id }),
  ).id;
}

/** One person who got a message and did everything once, at one moment. */
async function addListener(workspaceId: string, campaignId: string, at: Date) {
  const contactId = await createContact(workspaceId);
  const { id: campaignRecipientId } = only(
    await db()
      .insert(campaignRecipient)
      .values({ workspaceId, campaignId, contactId, channel: "email" })
      .returning({ id: campaignRecipient.id }),
  );
  const { id: messageId } = only(
    await db()
      .insert(message)
      .values({ workspaceId, campaignRecipientId, state: "sent", sentAt: at })
      .returning({ id: message.id }),
  );
  const { id: listenLinkId } = only(
    await db()
      .insert(listenLink)
      .values({
        workspaceId,
        campaignRecipientId,
        firstViewedAt: at,
        sessions: 1,
        plays: 1,
        downloads: 1,
      })
      .returning({ id: listenLink.id }),
  );
  await addVisit(workspaceId, listenLinkId, at, ["page_view", "play_start", "download"]);
  await db().insert(feedback).values({ workspaceId, listenLinkId, rating: 5, createdAt: at });
  await db().insert(reply).values({ workspaceId, messageId, source: "manual", receivedAt: at });
  return { listenLinkId, messageId, campaignRecipientId };
}

async function addVisit(
  workspaceId: string,
  listenLinkId: string,
  at: Date,
  types: (typeof listenEvent.$inferInsert)["type"][],
) {
  const listenSessionId = randomUUID();
  await db()
    .insert(listenSession)
    .values({ id: listenSessionId, workspaceId, listenLinkId, startedAt: at });
  await db()
    .insert(listenEvent)
    .values(types.map((type) => ({ workspaceId, listenSessionId, type, createdAt: at })));
}

describe("countActivity", () => {
  let workspaceId: string;
  let campaignId: string;
  beforeEach(async () => {
    workspaceId = await createWorkspace();
    campaignId = await createCampaign(workspaceId);
  });

  const each = (n: number) => Object.fromEntries(KEYS.map((key) => [key, n]));

  it("counts everything over all time and only what happened within dates", async () => {
    await addListener(workspaceId, campaignId, november);
    await addListener(workspaceId, campaignId, december);
    await addListener(workspaceId, campaignId, december);
    expect(await counts(workspaceId, ALL)).toEqual(each(3));
    expect(await counts(workspaceId, onlyNovember)).toEqual(each(1));
    expect(await counts(workspaceId, fromDecember)).toEqual(each(2));
  });

  it("has this morning in Today and last night not, on the artist's clock", async () => {
    // In Auckland 10 December begins at 11:00 UTC on the 9th.
    await addListener(workspaceId, campaignId, new Date("2026-12-09T10:59:00.000Z"));
    await addListener(workspaceId, campaignId, new Date("2026-12-09T18:00:00.000Z"));
    const evening = new Date("2026-12-10T08:00:00.000Z");
    const today = homePeriodRange({ kind: "today" }, evening, "Pacific/Auckland");
    expect(await counts(workspaceId, today)).toEqual(each(1));
    const tomorrow = homePeriodRange({ kind: "today" }, december, "Pacific/Auckland");
    expect(await counts(workspaceId, tomorrow)).toEqual(each(0));
    expect(await counts(workspaceId, ALL)).toEqual(each(2));
  });

  it("includes the first moment and leaves out the end", async () => {
    await addListener(workspaceId, campaignId, december);
    const next = new Date(december.getTime() + 1);
    expect(await counts(workspaceId, { from: december, before: next })).toEqual(each(1));
    expect(await counts(workspaceId, { from: null, before: december })).toEqual(each(0));
  });

  it("counts someone who comes back once, in every period they were there", async () => {
    const { listenLinkId, messageId } = await addListener(workspaceId, campaignId, november);
    await addVisit(workspaceId, listenLinkId, december, ["page_view", "play_start"]);
    await addVisit(workspaceId, listenLinkId, december, ["page_view", "play_start"]);
    await db()
      .insert(reply)
      .values({ workspaceId, messageId, source: "manual", receivedAt: december });
    expect(await counts(workspaceId, fromDecember)).toEqual({
      sent: 0,
      opened: 1,
      played: 1,
      feedback: 0,
      replied: 1,
      downloaded: 0,
    });
    expect(await counts(workspaceId, ALL)).toEqual(each(1));
  });

  it("takes a SoundCloud press as an open and never as a play", async () => {
    const { listenLinkId } = await addListener(workspaceId, campaignId, november);
    await addVisit(workspaceId, listenLinkId, december, ["soundcloud_open"]);
    expect(await counts(workspaceId, fromDecember)).toMatchObject({ opened: 1, played: 0 });
  });

  it("counts only messages that went out", async () => {
    const { campaignRecipientId } = await addListener(workspaceId, campaignId, december);
    await db()
      .insert(message)
      .values({ workspaceId, campaignRecipientId, kind: "follow_up", state: "draft" });
    expect(await countActivity(workspaceId, "sent", ALL, false)).toBe(1);
    expect(await countActivity(workspaceId, "sent", fromDecember, false)).toBe(1);
  });

  it("keeps workspaces apart, and sample activity apart from real", async () => {
    await addListener(workspaceId, campaignId, december);
    const sampleCampaignId = await createCampaign(workspaceId, true);
    await addListener(workspaceId, sampleCampaignId, december);
    await addListener(workspaceId, sampleCampaignId, december);
    const otherId = await createWorkspace();
    for (const range of [ALL, fromDecember]) {
      expect(await counts(workspaceId, range, false)).toEqual(each(1));
      expect(await counts(workspaceId, range, true)).toEqual(each(2));
      expect(await counts(otherId, range)).toEqual(each(0));
    }
  });
});

describe("a member's Home", () => {
  async function addMember(workspaceId: string): Promise<string> {
    const { id } = only(
      await db()
        .insert(user)
        .values({ name: "Sam Example", email: `member-${randomUUID()}@example.com` })
        .returning({ id: user.id }),
    );
    await db().insert(workspaceMember).values({ workspaceId, userId: id });
    return id;
  }

  it("remembers the squares and the dates apart, for this member only", async () => {
    const workspaceId = await createWorkspace();
    const memberId = await addMember(workspaceId);
    const colleagueId = await addMember(workspaceId);
    const defaults = {
      squares: ["sent", "played", "replied", "awaiting"],
      period: { kind: "all" },
      since: null,
      from: null,
      to: null,
    };
    expect(await getHomeSquaresChoice(workspaceId, memberId)).toEqual(defaults);

    await saveHomePeriod(workspaceId, memberId, { kind: "30d" }, december);
    await saveHomeSquares(workspaceId, memberId, ["tracks", "opened", "played", "contacts"]);
    expect(await getHomeSquaresChoice(workspaceId, memberId)).toEqual({
      ...defaults,
      squares: ["tracks", "opened", "played", "contacts"],
      period: { kind: "30d" },
    });
    expect(await getHomeSquaresChoice(workspaceId, colleagueId)).toEqual(defaults);

    await saveHomeSquares(workspaceId, memberId, null);
    expect((await getHomeSquaresChoice(workspaceId, memberId)).squares).toEqual(defaults.squares);
  });

  it("keeps the last start and the last dates while another period shows", async () => {
    const workspaceId = await createWorkspace();
    const memberId = await addMember(workspaceId);
    // From the button "Start from today", which Home had until 2027.
    await db()
      .insert(memberPreference)
      .values({ workspaceId, userId: memberId, homePeriod: "since", homeSince: november });
    const custom = { kind: "custom", from: "2026-12-01", to: "2026-12-24" } as const;
    await saveHomePeriod(workspaceId, memberId, custom, december);
    expect(await getHomeSquaresChoice(workspaceId, memberId)).toMatchObject({
      period: custom,
      since: november,
    });
    await saveHomePeriod(workspaceId, memberId, { kind: "since" }, december);
    expect(await getHomeSquaresChoice(workspaceId, memberId)).toMatchObject({
      period: { kind: "since", since: november },
      from: "2026-12-01",
      to: "2026-12-24",
    });
    await saveHomePeriod(workspaceId, memberId, { kind: "today" }, december);
    expect(await getHomeSquaresChoice(workspaceId, memberId)).toMatchObject({
      period: { kind: "today" },
      since: november,
    });
  });

  it("leaves the Sent squares alone", async () => {
    const workspaceId = await createWorkspace();
    const memberId = await addMember(workspaceId);
    await db()
      .insert(memberPreference)
      .values({ workspaceId, userId: memberId, sentTiles: ["replied"] });
    await saveHomeSquares(workspaceId, memberId, ["tracks", "opened", "played", "contacts"]);
    await saveHomePeriod(workspaceId, memberId, { kind: "year" }, december);
    const { sentTiles } = only(
      await db()
        .select({ sentTiles: memberPreference.sentTiles })
        .from(memberPreference)
        .where(
          and(eq(memberPreference.workspaceId, workspaceId), eq(memberPreference.userId, memberId)),
        ),
    );
    expect(sentTiles).toEqual(["replied"]);
  });
});
