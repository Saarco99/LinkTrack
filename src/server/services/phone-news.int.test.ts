import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createListenFixture, createReleaseFixture } from "@tests/integration/listening-fixtures";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { createPrivatePool, tries } from "@tests/integration/private-pools";
import { createPushDevice } from "@tests/support/push-device";
import { db } from "@/server/db/client";
import {
  campaignRecipient,
  catalogLink,
  catalogLinkTrack,
  contact,
  feedback,
  message,
  poolBlock,
  poolEntry,
  poolNotification,
  privatePoolMember,
  privatePoolTrack,
  pushDevice,
  pushPreference,
  release,
  reply,
  session,
  track,
  user,
} from "@/server/db/schema";
import { recordCatalogBeacon } from "@/server/repositories/catalog-activity";
import { recordBeacon, recordDownload } from "@/server/repositories/listen-activity";
import { setContactBell } from "@/server/repositories/contact-bell";
import { addSampleData } from "@/server/repositories/sample-data";
import * as listeners from "./listeners";
import { setNewsSwitch, setShowNames, turnOnDevice } from "./phone-devices";
import { sendPhoneNews, testMessage } from "./phone-news";
import type { PhoneMessage, PhoneSender } from "./phone-sender";
import { putInPool } from "./pool";
import { recordOptOut } from "./suppression";
import { markChatRead, readChat, sendMessage } from "./pool-chats";
import { markPrivateTracksSeen } from "./private-pool-tracks";
import { takeOutOfPrivatePool } from "./private-pools";

let poolIsThere = true;
beforeEach(async () => {
  poolIsThere = true;
  vi.spyOn(listeners, "poolIsThereFor").mockImplementation(async () => poolIsThere);
  await db().delete(pushDevice);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);

/** A phone of this person, who last opened LinkTrack an hour ago. */
async function phoneOf(userId: string, openedAt = ago(3600), host = "web.push.apple.com") {
  const [row] = await db()
    .insert(session)
    .values({ userId, token: randomUUID(), expiresAt: sql`now() + interval '1 day'` })
    .returning({ id: session.id });
  const endpoint = `https://${host}/${randomUUID()}`;
  const device = { endpoint, ...createPushDevice().keys };
  await turnOnDevice({ userId, sessionId: row!.id }, device);
  await opened(userId, openedAt);
  return { userId, sessionId: row!.id, endpoint };
}
const setTimes = (
  userId: string,
  times: Partial<Pick<typeof pushPreference.$inferInsert, "openedAt" | "toldUntil" | "bellUntil">>,
) => db().update(pushPreference).set(times).where(eq(pushPreference.userId, userId));
/** They last opened LinkTrack then, and heard nothing since. */
const opened = (userId: string, openedAt: Date) =>
  setTimes(userId, { openedAt, toldUntil: null, bellUntil: null });
/** The last notifications went out then. */
const told = (userId: string, seconds: number) =>
  setTimes(userId, { toldUntil: ago(seconds), bellUntil: ago(seconds) });

const sender = (
  send: (...message: Parameters<PhoneSender>) => ReturnType<PhoneSender>,
  reaches: PhoneSender["reaches"] = () => true,
): PhoneSender => Object.assign(send, { reaches });

/** One run, or several at once: what went out, and to which address. */
async function run(times = 1) {
  const sent: (PhoneMessage & { to: string })[] = [];
  const send = sender(async (device, one) => {
    sent.push({ ...one, to: device.endpoint });
    return "sent";
  });
  await Promise.all(Array.from({ length: times }, () => sendPhoneNews({ send })));
  return sent;
}
const titles = async () => (await run()).map(({ title }) => title);

/** Somebody hears this much of the track on their private link. */
async function listens(
  link: { workspaceId: string; linkId: string },
  { heardMs = 30_000, at = ago(600), sessionId = randomUUID() } = {},
) {
  const claim = { sessionId, issuedAt: new Date(at.getTime() - 120_000) };
  const outcome = await recordBeacon(link.workspaceId, link.linkId, {
    claim,
    beacon: { visible: true, events: ["page_view", "play_start"], listenedMs: heardMs },
    uaClass: "mobile",
    ipHash: null,
    now: at,
  });
  expect(outcome.accepted).toBe(true);
  return sessionId;
}

describe("news about private links", () => {
  it("is one notification with the number of people, for each device", async () => {
    const { workspaceId, userId } = await createArtist();
    const first = await createListenFixture({ workspaceId });
    const second = await createListenFixture({
      workspaceId,
      reuse: { trackId: first.trackId, contactId: first.contactId },
    });
    const third = await createListenFixture({
      workspaceId,
      reuse: { trackId: first.trackId, campaignId: first.campaignId },
    });
    await phoneOf(userId);
    await phoneOf(userId);
    expect(await run()).toEqual([]);

    await opened(userId, ago(3600));
    // The same person twice, by two links of theirs, and somebody else.
    for (const link of [first, second, third]) await listens(link);
    const sent = await run();
    expect(sent).toMatchObject(
      Array.from({ length: 2 }, () => ({
        kind: "plays",
        title: "2 people played your music",
        body: "Press to see who.",
        path: "/dashboard",
      })),
    );
    expect(new Set(sent.map(({ to }) => to)).size).toBe(2);
    expect(await run()).toEqual([]);
  });

  it("counts a play as everywhere else, and not an open or a few seconds", async () => {
    const { workspaceId, userId } = await createArtist();
    const link = await createListenFixture({ workspaceId });
    await phoneOf(userId);
    const sessionId = await listens(link, { heardMs: 5000 });
    expect(await run()).toEqual([]);
    await opened(userId, ago(3600));
    await listens(link, { heardMs: 5200, at: ago(500), sessionId });
    expect(await titles()).toEqual(["1 person played your music"]);
  });

  it("knows downloads, comments and replies, and leaves out what the artist typed in", async () => {
    const { workspaceId, userId } = await createArtist();
    const [one, two, three] = [
      await createListenFixture({ workspaceId }),
      await createListenFixture({ workspaceId }),
      await createListenFixture({ workspaceId }),
    ];
    await phoneOf(userId, ago(300));
    // Heard long ago, so only the download is new.
    const visit = await listens(one, { at: ago(900) });
    await recordDownload(workspaceId, one.linkId, visit, ago(100));
    await db()
      .insert(feedback)
      .values({ workspaceId, listenLinkId: two.linkId, rating: 4, updatedAt: ago(100) });
    const replyTo = async (recipientId: string, source: "imap" | "manual") => {
      const [sent] = await db()
        .insert(message)
        .values({ workspaceId, campaignRecipientId: recipientId, state: "sent", body: "Hi" })
        .returning({ id: message.id });
      await db()
        .insert(reply)
        // Written days ago, and found now.
        .values({
          workspaceId,
          messageId: sent!.id,
          source,
          receivedAt: ago(200_000),
          createdAt: ago(100),
        });
    };
    await replyTo(three.recipientId, "imap");
    await replyTo(one.recipientId, "manual");
    expect(await titles()).toEqual(["2 people answered you", "1 person downloaded your music"]);
  });

  it("hears a comment that comes after the first tap, and nothing of a deleted contact", async () => {
    const { workspaceId, userId } = await createArtist();
    const [here, erased] = [
      await createListenFixture({ workspaceId }),
      await createListenFixture({ workspaceId }),
    ];
    await phoneOf(userId, ago(300));
    // "Will you play it?" was days ago. Deleting a contact changes the row as well.
    for (const { linkId } of [here, erased]) {
      await db()
        .insert(feedback)
        .values({
          workspaceId,
          listenLinkId: linkId,
          willPlay: "yes",
          createdAt: ago(200_000),
          updatedAt: ago(100),
        });
    }
    await db()
      .update(campaignRecipient)
      .set({ contactId: null })
      .where(eq(campaignRecipient.id, erased.recipientId));
    expect(await titles()).toEqual(["1 person answered you"]);
  });

  it("counts the catalog, which has a page of its own", async () => {
    const { workspaceId, userId } = await createArtist();
    const { contactId, trackId } = await createListenFixture({ workspaceId });
    const [link] = await db()
      .insert(catalogLink)
      .values({ workspaceId, contactId })
      .returning({ id: catalogLink.id });
    await db().execute(sql`insert into catalog (workspace_id) values (${workspaceId})`);
    await db().execute(
      sql`insert into catalog_track (workspace_id, track_id, position) values (${workspaceId}, ${trackId}, 1)`,
    );
    await phoneOf(userId);
    await recordCatalogBeacon(workspaceId, link!.id, {
      claim: { sessionId: randomUUID(), issuedAt: ago(700) },
      beacon: {
        visible: true,
        events: ["page_view", "play_start"],
        listenedMs: 9000,
        track: trackId,
      },
      uaClass: "mobile",
      ipHash: null,
      now: ago(600),
    });
    await db()
      .update(catalogLinkTrack)
      .set({ willPlay: "yes", answeredAt: ago(500) })
      .where(eq(catalogLinkTrack.catalogLinkId, link!.id));
    expect(await run()).toMatchObject([
      { title: "1 person played your music", path: "/tracks/catalog/results" },
      { title: "1 person answered you", path: "/tracks/catalog/results" },
    ]);
  });

  it("never has anything of the sample data, or of another artist", async () => {
    const [own, other] = [await createArtist(), await createArtist()];
    const added = await addSampleData(own.workspaceId, {
      userId: own.userId,
      texts: {
        trackTitle: "Wrong Bus",
        trackVersion: "Original Mix",
        genre: "Techno",
        trackNotes: "",
        campaignName: "Round",
        subjectTemplate: "New",
        bodyTemplate: "Hi {{listen_link}}",
        subject: "New",
        bodyFor: () => "Hi {{listen_link}}",
        comments: { katrin: "Good.", sanne: "Good." },
        replySnippet: "WAV?",
      },
    });
    expect(added.ok).toBe(true);
    await phoneOf(own.userId, ago(90 * 24 * 3600));
    await listens(await createListenFixture({ workspaceId: other.workspaceId }));
    expect(await run()).toEqual([]);
  });
});

describe("the time", () => {
  it("is told once, also by runs at the same moment", async () => {
    const { workspaceId, userId } = await createArtist();
    const link = await createListenFixture({ workspaceId });
    await phoneOf(userId);
    await listens(link);
    expect(await run(5)).toHaveLength(1);
  });

  it("makes one notification of a day in which the worker stood still", async () => {
    const { workspaceId, userId } = await createArtist();
    await phoneOf(userId, ago(24 * 3600));
    for (let hour = 1; hour <= 6; hour += 1) {
      await listens(await createListenFixture({ workspaceId }), { at: ago(hour * 3600) });
    }
    expect(await titles()).toEqual(["6 people played your music"]);
  });

  it("leaves what is being saved right now to the next run, and then tells it", async () => {
    const { workspaceId, userId } = await createArtist();
    const link = await createListenFixture({ workspaceId });
    await phoneOf(userId);
    await listens(link, { at: new Date() });
    expect(await run()).toEqual([]);
    await db().execute(sql`update listen_event set created_at = created_at - interval '11 seconds'
      where workspace_id = ${workspaceId}`);
    expect(await titles()).toEqual(["1 person played your music"]);
  });

  it("has nothing about the past for somebody who turns them on", async () => {
    const { workspaceId, userId } = await createArtist();
    await listens(await createListenFixture({ workspaceId }));
    const [row] = await db()
      .insert(session)
      .values({ userId, token: randomUUID(), expiresAt: sql`now() + interval '1 day'` })
      .returning({ id: session.id });
    const device = { endpoint: `https://web.push.apple.com/${randomUUID()}` };
    await turnOnDevice({ userId, sessionId: row!.id }, { ...device, ...createPushDevice().keys });
    expect(await run()).toEqual([]);
  });

  it("goes on for the others when one person's news cannot be read", async () => {
    const [broken, fine] = [await createArtist(), await createArtist()];
    for (const { userId, workspaceId } of [broken, fine]) {
      await phoneOf(userId);
      await listens(await createListenFixture({ workspaceId }));
    }
    const email = `broken-${randomUUID()}@example.com`;
    await db().update(user).set({ email }).where(eq(user.id, broken.userId));
    vi.spyOn(listeners, "poolIsThereFor").mockImplementation(async (account) => {
      if (account.email === email) throw new Error("no");
      return false;
    });
    expect(await titles()).toEqual(["1 person played your music"]);
    // It was not taken, so the next run has it.
    vi.spyOn(listeners, "poolIsThereFor").mockResolvedValue(false);
    expect(await titles()).toEqual(["1 person played your music"]);
  });
});

it("goes on after a day without LinkTrack, when the sign-in has run out", async () => {
  const { workspaceId, userId } = await createArtist();
  await phoneOf(userId);
  await db()
    .update(session)
    .set({ expiresAt: sql`now() - interval '3 days'` })
    .where(eq(session.userId, userId));
  await listens(await createListenFixture({ workspaceId }));
  expect(await titles()).toEqual(["1 person played your music"]);
});

describe("the number", () => {
  it("is everything since they last opened LinkTrack, and goes out only with something new", async () => {
    const { workspaceId, userId } = await createArtist();
    await phoneOf(userId);
    const [first, second] = [
      await createListenFixture({ workspaceId }),
      await createListenFixture({ workspaceId }),
    ];
    await listens(first, { at: ago(1200) });
    await listens(second, { at: ago(1100) });
    expect(await titles()).toEqual(["2 people played your music"]);
    await told(userId, 1000);
    expect(await run()).toEqual([]);

    // The third person, and one of the two again.
    await listens(await createListenFixture({ workspaceId }), { at: ago(400) });
    await listens(first, { at: ago(390) });
    expect(await titles()).toEqual(["3 people played your music"]);

    // What the notice on the screen says already does not go out again beside it.
    await told(userId, 380);
    await db()
      .insert(feedback)
      .values({ workspaceId, listenLinkId: first.linkId, rating: 4, updatedAt: ago(60) });
    expect(await titles()).toEqual(["1 person answered you"]);
  });

  it("starts again when they open LinkTrack on one of their devices", async () => {
    const { workspaceId, userId } = await createArtist();
    await phoneOf(userId);
    await listens(await createListenFixture({ workspaceId }), { at: ago(1200) });
    await told(userId, 1000);
    await setTimes(userId, { openedAt: ago(500) });
    expect(await run()).toEqual([]);
    await listens(await createListenFixture({ workspaceId }), { at: ago(300) });
    expect(await titles()).toEqual(["1 person played your music"]);
  });

  it("has what could not be sent before", async () => {
    const { workspaceId, userId } = await createArtist();
    await phoneOf(userId);
    await listens(await createListenFixture({ workspaceId }), { at: ago(1200) });
    await sendPhoneNews({ send: sender(async () => "failed") });
    await told(userId, 1000);
    await listens(await createListenFixture({ workspaceId }), { at: ago(300) });
    expect(await titles()).toEqual(["2 people played your music"]);
  });

  it("does not go out for what they saw in LinkTrack in that same moment", async () => {
    const { workspaceId, userId } = await createArtist();
    await phoneOf(userId);
    await listens(await createListenFixture({ workspaceId }));
    // Between reading the news and sending it, they open LinkTrack.
    vi.spyOn(listeners, "poolBlockReason").mockImplementation(async () => {
      await setTimes(userId, { openedAt: new Date() });
      return null;
    });
    expect(await run()).toEqual([]);
  });
});

describe("a busy evening", () => {
  it("is at most one batch every 5 minutes, and the next one has the rest", async () => {
    const { workspaceId, userId } = await createArtist();
    await phoneOf(userId);
    await listens(await createListenFixture({ workspaceId }), { at: ago(900) });
    await told(userId, 200);
    await listens(await createListenFixture({ workspaceId }), { at: ago(100) });
    expect(await run()).toEqual([]);
    await told(userId, 311);
    expect(await titles()).toEqual(["2 people played your music"]);
  });

  it("holds nobody up behind one person whose company does not answer", async () => {
    for (const { userId, workspaceId } of [await createArtist(), await createArtist()]) {
      await phoneOf(userId);
      await listens(await createListenFixture({ workspaceId }));
    }
    // Whoever is first gets an answer only after the other one was told.
    const answers = Promise.withResolvers<void>();
    let asked = 0;
    const run = await sendPhoneNews({
      send: sender(async () => {
        asked += 1;
        if (asked === 1) await answers.promise;
        else answers.resolve();
        return "sent";
      }),
    });
    expect(run).toEqual({ people: 2, sent: 2 });
  });

  it("keeps the news of people whose company was given up, except on their other device", async () => {
    const MOZILLA = "updates.push.services.mozilla.com";
    const [onlyApple, both] = [await createArtist(), await createArtist()];
    for (const { userId, workspaceId } of [onlyApple, both]) {
      await phoneOf(userId);
      await listens(await createListenFixture({ workspaceId }));
    }
    await phoneOf(both.userId, ago(3600), MOZILLA);
    const reached: string[] = [];
    const isApple = (endpoint: string) => endpoint.includes("apple");
    const send = sender(
      async ({ endpoint }) => {
        if (isApple(endpoint)) return "failed";
        reached.push(new URL(endpoint).hostname);
        return "sent";
      },
      ({ endpoint }) => !isApple(endpoint),
    );
    expect(await sendPhoneNews({ send })).toEqual({ people: 1, sent: 1 });
    expect(reached).toEqual([MOZILLA]);
    // Apple answers again a minute later. Nobody waits five minutes, and nobody hears it twice.
    const next = await run();
    expect(next.map(({ title }) => title)).toEqual(["1 person played your music"]);
    expect(isApple(next[0]!.to)).toBe(true);
  });

  it("leaves whom it has no time for to the next run", async () => {
    const people = [await createArtist(), await createArtist()];
    for (const { userId, workspaceId } of people) {
      await phoneOf(userId);
      await listens(await createListenFixture({ workspaceId }));
    }
    expect(await sendPhoneNews({ send: sender(async () => "sent"), startsWithinMs: 0 })).toEqual({
      people: 0,
      sent: 0,
    });
    expect(await titles()).toHaveLength(2);
  });
});

describe("who hears nothing", () => {
  it("is somebody who signed out, who is suspended, who forgot the device, or who said no", async () => {
    const people = await Promise.all(Array.from({ length: 4 }, () => createArtist()));
    const [out, forgot, suspended, no] = people;
    for (const { userId, workspaceId } of people) {
      await phoneOf(userId);
      await listens(await createListenFixture({ workspaceId }));
    }
    await db().delete(session).where(eq(session.userId, out!.userId));
    await db()
      .update(pushDevice)
      .set({ seenAt: sql`now() - interval '91 days'` })
      .where(eq(pushDevice.userId, forgot!.userId));
    await db()
      .update(user)
      .set({ suspendedAt: sql`now()` })
      .where(eq(user.id, suspended!.userId));
    await setNewsSwitch(no!.userId, "plays", false);
    expect(await run()).toEqual([]);
    // Turned on again, which somebody does in LinkTrack, it is about what comes then.
    await setNewsSwitch(no!.userId, "plays", true);
    expect(await run()).toEqual([]);
  });
});

describe("the pool", () => {
  async function talk() {
    const artist = await createArtist();
    const listenerId = await createListener();
    const trackId = await createUploaded(artist.workspaceId, "Night Drive");
    await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
    const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
    const listener = { userId: listenerId, workspaceId: null };
    const sent = await sendMessage(listener, { entryId: entry!.id, text: "Great track" });
    if (!sent.ok) throw new Error(sent.code);
    await db().execute(sql`update pool_message set created_at = now() - interval '1 minute'
      where chat_id = ${sent.chatId}`);
    return { artist, listenerId, entryId: entry!.id, chatId: sent.chatId };
  }

  it("tells of unread messages and new notifications in one, without a word of them", async () => {
    const { artist, entryId } = await talk();
    await phoneOf(artist.userId);
    expect(await run()).toMatchObject([
      { kind: "pool", title: "1 new message in your inbox", path: "/pool/inbox" },
    ]);
    // Still unread, and told already.
    expect(await run()).toEqual([]);

    await db()
      .insert(poolNotification)
      .values({
        userId: artist.userId,
        workspaceId: artist.workspaceId,
        entryId,
        kind: "listeners",
        number: 10,
        createdAt: ago(60),
      });
    await told(artist.userId, 400);
    const [both] = await run();
    expect(both!.title).toBe("1 new message and 1 notification in your inbox");
    expect(JSON.stringify(both)).not.toMatch(/Mara|Nova|Night Drive|Great/);
  });

  it("leaves out what was read, and is silent when it is off, not there, or closed to them", async () => {
    const { artist, chatId, entryId } = await talk();
    const { userId, workspaceId } = artist;
    await phoneOf(userId);
    const again = () => opened(userId, ago(3600));

    poolIsThere = false;
    expect(await run()).toEqual([]);
    poolIsThere = true;
    await again();
    await setNewsSwitch(userId, "pool", false);
    expect(await run()).toEqual([]);
    await setNewsSwitch(userId, "pool", true);
    await again();
    await db().insert(poolBlock).values({ userId, reason: "test" });
    expect(await run()).toEqual([]);
    await db().delete(poolBlock).where(eq(poolBlock.userId, userId));
    await again();
    expect(await titles()).toEqual(["1 new message in your inbox"]);

    await again();
    const chat = await readChat({ userId, workspaceId }, chatId);
    await markChatRead({ userId, workspaceId }, { chatId, messageId: chat!.messages[0]!.id });
    await db()
      .insert(poolNotification)
      .values({
        userId,
        workspaceId,
        entryId,
        kind: "time_over",
        createdAt: ago(60),
        readAt: ago(30),
      });
    expect(await run()).toEqual([]);
  });
});

describe("private pools", () => {
  /** A minute ago, in a pool where everybody tries private pools. */
  async function trackComesIn() {
    const made = await createPrivatePool();
    for (const userId of [made.maker.userId, made.friend.userId, made.listenerId]) {
      await tries(userId, "privatePools");
    }
    await db()
      .update(privatePoolTrack)
      .set({ addedAt: ago(60) })
      .where(eq(privatePoolTrack.id, made.id));
    await db()
      .update(privatePoolMember)
      .set({ seenAt: ago(3600) })
      .where(eq(privatePoolMember.poolId, made.pool.id));
    return made;
  }

  it("tells everybody but its artist of a new track, by number alone", async () => {
    const { maker, friend, listenerId } = await trackComesIn();
    const phones = await Promise.all([maker.userId, listenerId].map((userId) => phoneOf(userId)));
    await phoneOf(friend.userId);
    await setShowNames(phones[1]!, true);
    const sent = await run();
    expect(sent.map(({ to }) => to).sort()).toEqual(phones.map(({ endpoint }) => endpoint).sort());
    for (const one of sent) {
      expect(one).toMatchObject({
        kind: "privatePools",
        title: "1 new track in your private pools",
        path: "/pool/private",
      });
      expect(JSON.stringify(one)).not.toMatch(/Night Crew|Not out yet|Ben|Nova/);
    }
    expect(await run()).toEqual([]);
  });

  it("tells of a message from there also without the track pool, whose own news stay silent", async () => {
    const { friend, listenerId, id, trackId } = await trackComesIn();
    poolIsThere = false;
    const sent = await sendMessage(
      { userId: listenerId, workspaceId: null },
      { placeId: id, text: "Great track" },
    );
    if (!sent.ok) throw new Error(sent.code);
    await db().execute(sql`update pool_message set created_at = now() - interval '1 minute'
      where chat_id = ${sent.chatId}`);
    const [entry] = await db()
      .insert(poolEntry)
      .values({
        workspaceId: friend.workspaceId,
        trackId,
        title: "Not out yet",
        genres: ["techno"],
        startsAt: sql`now() - interval '14 days'`,
        endsAt: sql`now()`,
      })
      .returning({ id: poolEntry.id });
    await db()
      .insert(poolNotification)
      .values({
        userId: friend.userId,
        workspaceId: friend.workspaceId,
        entryId: entry!.id,
        kind: "time_over",
        createdAt: ago(60),
      });
    await phoneOf(friend.userId);
    expect(await titles()).toEqual(["1 new message in your inbox"]);
  });

  it("is silent when it is off, was seen, or they are not in the pool any more", async () => {
    const { pool, maker, listenerId, id } = await trackComesIn();
    await phoneOf(listenerId);
    const again = () => opened(listenerId, ago(3600));
    await setNewsSwitch(listenerId, "privatePools", false);
    await again();
    expect(await run()).toEqual([]);
    await setNewsSwitch(listenerId, "privatePools", true);
    await again();
    expect(await titles()).toEqual(["1 new track in your private pools"]);
    await again();
    await markPrivateTracksSeen({ userId: listenerId, poolId: pool.id, newestId: id });
    expect(await run()).toEqual([]);
    await db()
      .update(privatePoolMember)
      .set({ seenAt: ago(3600) })
      .where(eq(privatePoolMember.poolId, pool.id));
    await takeOutOfPrivatePool({ userId: maker.userId, poolId: pool.id, otherId: listenerId });
    expect(await run()).toEqual([]);
  });
});

it("has a text for a test, with a made-up name where names are shown", () => {
  expect(testMessage("/settings/profile", { showNames: false })).toEqual({
    kind: "test",
    title: "Notifications work",
    body: "This is how LinkTrack tells you that something is new.",
    path: "/settings/profile",
  });
  expect(testMessage("/settings/profile", { showNames: true })).toEqual({
    kind: "test",
    title: "Mara Example played your music",
    body: "Night Drive. This is a test: the name and the title are made up.",
    path: "/settings/profile",
  });
});

describe("names and track titles", () => {
  /** One phone that shows them, and one that does not. */
  async function twoPhones(userId: string) {
    const [studio, pocket] = [await phoneOf(userId), await phoneOf(userId)];
    expect(await setShowNames(studio, true)).toBe(true);
    return async () => {
      const sent = await run();
      const on = ({ endpoint }: { endpoint: string }) =>
        sent.filter(({ to }) => to === endpoint).map(({ title, body }) => [title, body]);
      return { studio: on(studio), pocket: on(pocket) };
    };
  }

  it("are only on the device that asked for them", async () => {
    const { workspaceId, userId } = await createArtist();
    const news = await twoPhones(userId);
    await listens(await createListenFixture({ workspaceId, contactName: "Mara Example" }));
    expect(await news()).toEqual({
      studio: [["Mara Example played your music", "Night Drive"]],
      pocket: [["1 person played your music", "Press to see who."]],
    });
  });

  it("name the newest person and title, and count the others", async () => {
    const { workspaceId, userId } = await createArtist();
    const news = await twoPhones(userId);
    const first = await createListenFixture({ workspaceId, contactName: "Mara Example" });
    const campaign = { trackId: first.trackId, campaignId: first.campaignId };
    const second = await createListenFixture({
      workspaceId,
      contactName: "Jonas Example",
      reuse: campaign,
    });
    // A play on a release stands under the name of the release, as on Home.
    const third = await createReleaseFixture({ workspaceId, contactName: "Ines Example" });
    await listens(first, { at: ago(900) });
    await listens(second, { at: ago(800) });
    expect((await news()).studio).toEqual([
      ["Jonas Example and 1 other played your music", "Night Drive"],
    ]);

    await opened(userId, ago(3600));
    const claim = { sessionId: randomUUID(), issuedAt: ago(700) };
    await recordBeacon(workspaceId, third.linkId, {
      claim,
      beacon: {
        visible: true,
        events: ["page_view", "play_start"],
        listenedMs: 9000,
        track: third.trackId,
      },
      uaClass: "mobile",
      ipHash: null,
      now: ago(600),
    });
    const [sentRelease] = await db().select().from(release).where(eq(release.id, third.releaseId));
    await db()
      .insert(feedback)
      .values({ workspaceId, listenLinkId: first.linkId, rating: 4, updatedAt: ago(100) });
    await recordDownload(workspaceId, second.linkId, randomUUID(), ago(100));
    expect((await news()).studio).toEqual([
      ["Ines Example and 2 others played your music", `${sentRelease!.title} and 1 more`],
      ["Mara Example answered you", "Night Drive"],
    ]);
  });

  it("are cut, so that every message still has the one length", async () => {
    const { workspaceId, userId } = await createArtist();
    const news = await twoPhones(userId);
    const long = "🎧".repeat(200);
    const link = await createListenFixture({ workspaceId, contactName: long });
    await db().update(track).set({ title: long }).where(eq(track.id, link.trackId));
    await listens(link);
    const [[title, body] = []] = (await news()).studio;
    expect(title).toBe(`${"🎧".repeat(29)}… played your music`);
    expect(body).toBe(`${"🎧".repeat(59)}…`);
    const message = { kind: "downloads", title, body, path: "/tracks/catalog/results" };
    // PADDED_BYTES in crypto/web-push.ts, which must not be the one to show the length.
    expect(Buffer.byteLength(JSON.stringify(message))).toBeLessThan(1024);
  });

  it("leave out somebody who was deleted from the contacts", async () => {
    const { workspaceId, userId } = await createArtist();
    const news = await twoPhones(userId);
    const link = await createListenFixture({ workspaceId, contactName: "Mara Example" });
    await listens(link);
    await db()
      .update(campaignRecipient)
      .set({ contactId: null })
      .where(eq(campaignRecipient.id, link.recipientId));
    expect((await news()).studio).toEqual([["1 person played your music", "Night Drive"]]);
  });
});

describe("a contact with a bell", () => {
  /** The bell has been on for an hour. */
  async function bell(workspaceId: string, contactId: string) {
    expect(await setContactBell(workspaceId, contactId, true)).toBe(true);
    await db()
      .update(contact)
      .set({ bellSince: ago(3600) })
      .where(eq(contact.id, contactId));
  }
  const opens = async (
    link: { workspaceId: string; linkId: string },
    { at = ago(600), sessionId = randomUUID() } = {},
  ) => {
    await recordBeacon(link.workspaceId, link.linkId, {
      claim: { sessionId, issuedAt: new Date(at.getTime() - 120_000) },
      beacon: { visible: true, events: ["page_view"], listenedMs: 0 },
      uaClass: "mobile",
      ipHash: null,
      now: at,
    });
    return sessionId;
  };
  const messageTo = async ({ workspaceId, recipientId }: Record<string, string>) => {
    const [sent] = await db()
      .insert(message)
      .values({
        workspaceId: workspaceId!,
        campaignRecipientId: recipientId!,
        state: "sent",
        body: "Hi",
      })
      .returning({ id: message.id });
    return sent!.id;
  };

  it("gives one for the first open and one for the first play, and no more of that track", async () => {
    const { workspaceId, userId } = await createArtist();
    const link = await createListenFixture({ workspaceId, contactName: "Mara Example" });
    const messageId = await messageTo({ ...link });
    await bell(workspaceId, link.contactId);
    await setShowNames(await phoneOf(userId), true);
    const sessionId = await opens(link, { at: ago(300) });
    expect(await run(5)).toMatchObject([
      {
        title: "Mara Example opened the page of your track",
        body: "Night Drive",
        path: `/sent?message=${messageId}`,
      },
    ]);
    // At once: these do not wait for the quiet minutes. And the kinds differ, so both stay.
    await told(userId, 200);
    await listens(link, { at: ago(100), sessionId });
    const played = await run(5);
    expect(played).toMatchObject([{ title: "Mara Example played your track" }]);
    expect(played[0]!.kind).toMatch(/^bell:played:/);
    // Another visit, and another link for the same track: known already.
    await opened(userId, ago(60));
    await listens(link, { at: ago(50) });
    const again = await createListenFixture({
      workspaceId,
      reuse: { trackId: link.trackId, contactId: link.contactId },
    });
    await opens(again, { at: ago(40) });
    expect((await run()).map(({ kind }) => kind)).toEqual(["plays"]);
  });

  it("says nothing of a person where names are off", async () => {
    const { workspaceId, userId } = await createArtist();
    const track = await createListenFixture({ workspaceId, contactName: "Mara Example" });
    const release = await createReleaseFixture({ workspaceId, contactName: "Jonas Example" });
    for (const { contactId } of [track, release]) await bell(workspaceId, contactId);
    await phoneOf(userId);
    await listens(track);
    await opens(release, { at: ago(500) });
    expect(await run()).toMatchObject([
      { title: "Somebody with a bell played your track", body: "Press to see who." },
      {
        title: "Somebody with a bell opened the page of your EP or album",
        body: "Press to see who.",
      },
    ]);
  });

  it("is not counted with the others", async () => {
    const { workspaceId, userId } = await createArtist();
    const [mara, other, third] = [
      await createListenFixture({ workspaceId }),
      await createListenFixture({ workspaceId }),
      await createListenFixture({ workspaceId }),
    ];
    await bell(workspaceId, mara.contactId);
    await phoneOf(userId);
    await listens(mara, { at: ago(1200) });
    await listens(other, { at: ago(1100) });
    expect(await titles()).toEqual([
      "Somebody with a bell played your track",
      "1 person played your music",
    ]);
    // She plays it again. Nobody new, and the number on the screen stays true.
    await told(userId, 1000);
    await listens(mara, { at: ago(900) });
    expect(await run()).toEqual([]);
    await listens(third, { at: ago(800) });
    expect(await titles()).toEqual(["2 people played your music"]);
  });

  it("counts the catalog, and a track that they heard there is no first time on a link", async () => {
    const { workspaceId, userId } = await createArtist();
    const link = await createListenFixture({ workspaceId });
    const { contactId, trackId } = link;
    const [page] = await db()
      .insert(catalogLink)
      .values({ workspaceId, contactId })
      .returning({ id: catalogLink.id });
    await db().execute(sql`insert into catalog (workspace_id) values (${workspaceId})`);
    await db().execute(
      sql`insert into catalog_track (workspace_id, track_id, position) values (${workspaceId}, ${trackId}, 1)`,
    );
    await bell(workspaceId, contactId);
    await phoneOf(userId);
    await recordCatalogBeacon(workspaceId, page!.id, {
      claim: { sessionId: randomUUID(), issuedAt: ago(700) },
      beacon: {
        visible: true,
        events: ["page_view", "play_start"],
        listenedMs: 9000,
        track: trackId,
      },
      uaClass: "mobile",
      ipHash: null,
      now: ago(600),
    });
    expect(await run()).toMatchObject([
      { title: "Somebody with a bell played your track", path: "/tracks/catalog/results" },
    ]);
    await told(userId, 550);
    await listens(link, { at: ago(500) });
    expect(await run()).toMatchObject([
      { title: "Somebody with a bell opened the page of your track" },
    ]);
  });

  it("is silent about the time before the bell, after an opt-out, and when it is off", async () => {
    const { workspaceId, userId } = await createArtist();
    const [before, out, off] = [
      await createListenFixture({ workspaceId }),
      await createListenFixture({ workspaceId }),
      await createListenFixture({ workspaceId }),
    ];
    await phoneOf(userId);
    await setContactBell(workspaceId, before.contactId, true);
    for (const { contactId } of [out, off]) await bell(workspaceId, contactId);
    await setContactBell(workspaceId, off.contactId, false);
    expect(
      await recordOptOut(workspaceId, out.contactId, {
        source: "manual",
        actor: { kind: "user", userId },
      }),
    ).toMatchObject({ ok: true });
    for (const link of [before, out, off]) await listens(link);
    expect(await titles()).toEqual(["3 people played your music"]);
  });

  it("is told by the next run when it could not be sent", async () => {
    const { workspaceId, userId } = await createArtist();
    const link = await createListenFixture({ workspaceId });
    await bell(workspaceId, link.contactId);
    await phoneOf(userId);
    await listens(link);
    const nowhere = sender(
      async () => "failed",
      () => false,
    );
    expect(await sendPhoneNews({ send: nowhere })).toEqual({ people: 0, sent: 0 });
    expect(await titles()).toEqual(["Somebody with a bell played your track"]);
  });

  it("is only the artist's own to turn on, and never for a made-up contact", async () => {
    const { workspaceId } = await createArtist();
    const { workspaceId: other } = await createArtist();
    const { contactId } = await createListenFixture({ workspaceId });
    expect(await setContactBell(other, contactId, true)).toBe(false);
    await db().update(contact).set({ isSample: true }).where(eq(contact.id, contactId));
    expect(await setContactBell(workspaceId, contactId, true)).toBe(false);
    const [row] = await db().select().from(contact).where(eq(contact.id, contactId));
    expect(row!.bellSince).toBeNull();
  });
});
