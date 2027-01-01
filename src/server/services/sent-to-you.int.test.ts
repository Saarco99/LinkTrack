import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscription, createWorkspace } from "@tests/integration/fixtures";
import {
  accountHeaders,
  browserHeaders,
  createListenFixture,
  createReleaseFixture,
  type ListenFixture,
  type ListenFixtureOptions,
} from "@tests/integration/listening-fixtures";
import { signDownload, signListenSession } from "@/server/crypto/listening";
import { generateListenToken } from "@/server/crypto/tokens";
import { db, getPool } from "@/server/db/client";
import {
  campaignRecipient,
  contact,
  listenLink,
  message,
  track,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import { linkIdOfSentKey, sentKeyOf, type SentToYouMode } from "@/server/domain/sent-to-you";
import { eraseContact } from "@/server/repositories/contacts";
import { getFeedback } from "@/server/repositories/listen-links";
import { catalogOfListenToken, catalogUrlOfListenToken } from "./catalog-page";
import {
  addTester,
  listTesters,
  removeTester,
  setTesterFeature,
} from "@/server/repositories/testers";
import {
  acceptBeacon,
  loadListeningPage,
  loadOutNowPage,
  loadPrivacyNotice,
  loadSoundCloudHandoff,
  openListenLink,
  openSoundCloud,
  recordReleaseClick,
  startDownload,
  submitFeedback,
  submitOwnAnswer,
  submitRating,
  submitWillPlay,
} from "./listening";
import { streamArtwork, streamAudio, streamDownloadFile, type Fetch } from "./listening-media";
import { lookOfListenToken } from "./listening-look";
import { hasOptedOut, optOutByListenToken, optOutSenderName } from "./opt-out";
import { sentToYouStanding } from "./sent-to-you";
import { listSentPromos, sentPromosData } from "./sent-to-you-list";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const setting = vi.hoisted(() => ({
  mode: "open" as SentToYouMode,
  plans: true,
  request: new Headers(),
}));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return {
    env: () => ({ ...env(), SENT_TO_YOU: setting.mode, PLANS_ENABLED: setting.plans }),
  };
});
vi.mock("next/headers", () => ({ headers: async () => setting.request }));
beforeEach(() => {
  setting.mode = "open";
  setting.plans = true;
  setting.request = browserHeaders();
});
afterEach(() => vi.restoreAllMocks());

interface Account {
  userId: string;
  workspaceId: string;
  email: string;
  headers: Headers;
}

/** An artist with a confirmed address and Pro, unless it says something else. */
async function createAccount({
  confirmed = true,
  plan = "pro" as "pro" | "max" | null,
  email = `mara-${randomUUID()}@example.com`,
} = {}): Promise<Account> {
  const workspaceId = await createWorkspace("Mara's workspace");
  const [created] = await db()
    .insert(user)
    .values({ name: "Mara Voss", email, emailVerified: confirmed })
    .returning({ id: user.id });
  const userId = created!.id;
  await db().insert(workspaceMember).values({ workspaceId, userId, role: "owner" });
  if (plan) await createSubscription(workspaceId, { plan, status: "active" });
  return { userId, workspaceId, email, headers: await accountHeaders(userId) };
}

const signIn = (account: Account | null) => {
  setting.request = account?.headers ?? browserHeaders();
};

/** A promo that went out by email to this address. */
async function sendPromo(
  toAddress: string,
  values: Partial<typeof message.$inferInsert> = {},
  options: ListenFixtureOptions = {},
): Promise<ListenFixture & { key: string }> {
  const fixture = await createListenFixture(options);
  await db()
    .insert(message)
    .values({
      workspaceId: fixture.workspaceId,
      campaignRecipientId: fixture.recipientId,
      toAddress,
      state: "sent",
      sentAt: new Date(Date.now() - 60_000),
      ...values,
    });
  return { ...fixture, key: sentKeyOf(fixture.linkId) };
}

const keysOf = async (account: Account) =>
  (await listSentPromos(account, 1)).promos.map(({ key }) => key);

const dropbox = () =>
  vi.fn<Fetch>(async () => {
    const response = new Response(Uint8Array.of(1, 2, 3), {
      headers: { "content-type": "audio/mpeg" },
    });
    Object.defineProperty(response, "url", {
      value: "https://uc1.dl.dropboxusercontent.com/cd/0/inline/x",
    });
    return response;
  });

const described = async (response: Response) => ({
  status: response.status,
  headers: Object.fromEntries(response.headers),
  body: await response.text(),
});

/**
 * What every way to the promo answers to the person who asks now. They bring a
 * session and a download grant that were signed for the link, as somebody
 * would who copied whole addresses out of another person's browser.
 */
async function answersTo(key: string, linkId: string) {
  const headers = setting.request;
  const fetched = dropbox();
  const sid = signListenSession(linkId);
  const grant = signDownload({ linkId, trackId: null });
  const started = await startDownload({ token: key, signedSessionId: sid, headers });
  const beacon = { sid, visible: true, events: ["page_view"], listenedMs: 0 };
  return {
    link: await openListenLink(key),
    page: await loadListeningPage(key, headers),
    audio: await described(await streamAudio({ token: key, range: null, headers }, fetched)),
    range: await described(await streamAudio({ token: key, range: "bytes=0-1", headers }, fetched)),
    artwork: await described(await streamArtwork({ token: key }, fetched)),
    file: await described(
      await streamDownloadFile({
        token: key,
        expires: String(grant.expires),
        signature: grant.signature,
        range: null,
        headers,
      }),
    ),
    outNow: await loadOutNowPage(key, headers),
    privacy: await loadPrivacyNotice(key),
    look: await lookOfListenToken(key),
    handoff: await loadSoundCloudHandoff(key, sid),
    soundcloud: await openSoundCloud({ token: key, request: null, headers }),
    store: await recordReleaseClick({ token: key, body: {}, headers }),
    beacon: await acceptBeacon({ token: key, body: beacon, headers }),
    catalog: [await catalogOfListenToken(key), await catalogUrlOfListenToken(key)],
    rating: await submitRating({ token: key, rating: 1, signedSessionId: sid, headers }),
    ownAnswer: await submitOwnAnswer({
      token: key,
      sent: { question: "Which one?", answer: "This one" },
      signedSessionId: sid,
      headers,
    }),
    started,
    feedback: await submitFeedback({
      token: key,
      feedback: feedbackInputSchema.parse({ rating: "1", comment: "I should not be here." }),
      signedSessionId: null,
      headers,
    }),
    willPlay: await submitWillPlay({
      token: key,
      willPlay: "yes",
      signedSessionId: null,
      headers,
    }),
    sender: await optOutSenderName(key),
    fetched: fetched.mock.calls.length,
  };
}

/** Closed in the very same words as a listening link that never was. */
async function expectClosed(key: string) {
  const linkId = linkIdOfSentKey(key)!;
  const unknown = await answersTo(generateListenToken().token, linkId);
  expect(unknown.link).toBeNull();
  expect(unknown.audio.status).toBe(404);
  expect(await answersTo(key, linkId)).toEqual(unknown);
  expect(await answersTo(sentKeyOf(randomUUID()), linkId)).toEqual(unknown);
}

describe("whoever it was not sent to", () => {
  it("gets nothing without signing in", async () => {
    const account = await createAccount();
    const promo = await sendPromo(account.email, {}, { allowDownload: true });
    signIn(null);
    await expectClosed(promo.key);
  });

  it("gets nothing with another account, whatever its plan", async () => {
    const account = await createAccount();
    const promo = await sendPromo(account.email, {}, { allowDownload: true });
    const stranger = await createAccount({ plan: "max" });
    signIn(stranger);
    await expectClosed(promo.key);
    expect(await keysOf(stranger)).toEqual([]);
    expect(await getFeedback(promo.workspaceId, promo.linkId)).toBeNull();
  });

  it("gets nothing as the artist who sent it to somebody else", async () => {
    const artist = await createAccount();
    const promo = await sendPromo(
      `dj-${randomUUID()}@example.com`,
      {},
      { workspaceId: artist.workspaceId },
    );
    signIn(artist);
    await expectClosed(promo.key);
    expect(await keysOf(artist)).toEqual([]);
  });

  it("gets nothing with an address that is not confirmed", async () => {
    const account = await createAccount({ confirmed: false });
    const promo = await sendPromo(account.email);
    signIn(account);
    await expectClosed(promo.key);
    expect(await keysOf(account)).toEqual([]);
  });

  it("gets nothing on Basic, and while the list is off", async () => {
    const basic = await createAccount({ plan: null });
    const first = await sendPromo(basic.email);
    signIn(basic);
    expect(await sentToYouStanding(basic.userId, basic.workspaceId)).toBe("plan");
    await expectClosed(first.key);

    const account = await createAccount();
    const second = await sendPromo(account.email);
    signIn(account);
    setting.mode = "off";
    expect(await sentToYouStanding(account.userId, account.workspaceId)).toBe("off");
    await expectClosed(second.key);
  });

  it("gets nothing while the list is for testers, unless they are one", async () => {
    setting.mode = "testers";
    const admin = await createAccount();
    await db().update(user).set({ platformRole: "admin" }).where(eq(user.id, admin.userId));
    const forAdmin = await sendPromo(admin.email);
    signIn(admin);
    expect(await openListenLink(forAdmin.key)).not.toBeNull();

    const account = await createAccount({ confirmed: false });
    const promo = await sendPromo(account.email);
    signIn(account);
    const tester = { email: account.email, adminUserId: admin.userId };
    const standing = () => sentToYouStanding(account.userId, account.workspaceId);
    const expectNothing = async () => {
      expect(await standing()).toBe("off");
      await expectClosed(promo.key);
    };
    await expectNothing();

    // Anybody could have signed up with the address of a tester.
    await addTester({ ...tester, features: ["sentToYou"] });
    await expectNothing();
    await db().update(user).set({ emailVerified: true }).where(eq(user.id, account.userId));
    expect(await standing()).toBe("on");
    expect(await openListenLink(promo.key)).not.toBeNull();

    // Somebody who tries other things only.
    await setTesterFeature({ ...tester, feature: "pool", isOn: true });
    await setTesterFeature({ ...tester, feature: "artistPages", isOn: true });
    await setTesterFeature({ ...tester, feature: "sentToYou", isOn: false });
    await expectNothing();
    await setTesterFeature({ ...tester, feature: "sentToYou", isOn: true });
    expect(await standing()).toBe("on");

    // Off the list, from the next request on.
    const { id } = (await listTesters()).find(({ email }) => email === account.email)!;
    await removeTester({ id: id!, adminUserId: admin.userId });
    await expectNothing();
  });

  it("gets nothing as a tester on Basic, who reads that it comes with Pro", async () => {
    setting.mode = "testers";
    const basic = await createAccount({ plan: null });
    const promo = await sendPromo(basic.email);
    await addTester({ email: basic.email, features: ["sentToYou"], adminUserId: basic.userId });
    signIn(basic);
    expect(await sentToYouStanding(basic.userId, basic.workspaceId)).toBe("plan");
    await expectClosed(promo.key);
  });

  it("gets nothing without a workspace, because a plan belongs to one", async () => {
    const account = await createAccount();
    const promo = await sendPromo(account.email);
    await db().delete(workspaceMember).where(eq(workspaceMember.userId, account.userId));
    signIn(account);
    expect(await sentToYouStanding(account.userId, null)).toBe("off");
    await expectClosed(promo.key);
  });

  it("cannot tell from the work behind it whether a link exists", async () => {
    const account = await createAccount();
    const promo = await sendPromo(account.email);
    const asked = vi.spyOn(Pool.prototype, "query");
    const queriesFor = async (key: string) => {
      asked.mockClear();
      expect(await openListenLink(key)).toBeNull();
      return asked.mock.calls.map(([query]) =>
        typeof query === "string" ? query : (query as unknown as { text: string }).text,
      );
    };
    signIn(null);
    expect(await queriesFor(promo.key)).toEqual([]);
    expect(await queriesFor(sentKeyOf(randomUUID()))).toEqual([]);

    signIn(await createAccount());
    const forReal = await queriesFor(promo.key);
    expect(forReal.length).toBeGreaterThan(0);
    expect(forReal).toEqual(await queriesFor(sentKeyOf(randomUUID())));
  });
});

describe("the person it was sent to", () => {
  it("finds it in the list and opens the same link", async () => {
    const account = await createAccount();
    const promo = await sendPromo(account.email.toUpperCase().replace("EXAMPLE", "example"));
    signIn(account);
    const { promos, hasMore } = await listSentPromos(account, 1);
    expect(hasMore).toBe(false);
    expect(promos).toEqual([
      expect.objectContaining({
        key: promo.key,
        title: "Night Drive",
        version: "Extended Mix",
        artist: "Nova Lights",
        isRelease: false,
        isOut: false,
        isNew: true,
        played: false,
        rating: null,
        artworkSrc: null,
        isOwn: false,
        play: {
          player: expect.objectContaining({ kind: "audio", src: `/l/${promo.key}/audio?link=1` }),
          sessionId: expect.any(String),
        },
      }),
    ]);
    expect((await openListenLink(promo.key))?.id).toBe(promo.linkId);
    const page = await loadListeningPage(promo.key, account.headers);
    expect(page?.artistPreview).toBe(false);
    expect(page?.tracks[0].player).toMatchObject({ kind: "audio" });
  });

  it("loses it when the address changes or is no longer confirmed, at once", async () => {
    const account = await createAccount();
    const promo = await sendPromo(account.email);
    signIn(account);
    expect(await keysOf(account)).toEqual([promo.key]);

    await db().update(user).set({ emailVerified: false }).where(eq(user.id, account.userId));
    await expectClosed(promo.key);
    expect(await keysOf(account)).toEqual([]);

    const email = `new-${randomUUID()}@example.com`;
    const later = await sendPromo(email);
    await db().update(user).set({ emailVerified: true, email }).where(eq(user.id, account.userId));
    await expectClosed(promo.key);
    expect(await keysOf(account)).toEqual([later.key]);
  });

  it("never sees what did not reach them by email", async () => {
    const account = await createAccount();
    signIn(account);
    const others = [
      await sendPromo(account.email, { state: "draft", sentAt: null }),
      await sendPromo(account.email, { state: "approved", sentAt: null }),
      await sendPromo(account.email, { state: "queued", sentAt: null }),
      await sendPromo(account.email, { state: "failed", sentAt: null, failedAt: new Date() }),
      await sendPromo(account.email, { bouncedAt: new Date(), bounceReason: "other" }),
      await sendPromo(account.email, {}, { state: "not_issued" }),
    ];
    const byHand = await sendPromo(account.email);
    await db()
      .update(campaignRecipient)
      .set({ channel: "instagram" })
      .where(eq(campaignRecipient.id, byHand.recipientId));
    for (const { key } of [...others, byHand]) await expectClosed(key);
    expect(await keysOf(account)).toEqual([]);
  });

  it("loses a promo that the artist switches off, and one whose time is over", async () => {
    const account = await createAccount();
    signIn(account);
    const promo = await sendPromo(account.email);
    expect(await openListenLink(promo.key)).not.toBeNull();
    const later = new Date(Date.now() + 30 * 86_400_000);
    expect(await openListenLink(promo.key, later)).toBeNull();
    expect((await listSentPromos(account, 1, later)).promos).toEqual([]);
    await db()
      .update(listenLink)
      .set({ revokedAt: new Date() })
      .where(eq(listenLink.id, promo.linkId));
    await expectClosed(promo.key);
    expect(await keysOf(account)).toEqual([]);
  });

  it("loses it when the artist deletes the contact", async () => {
    const account = await createAccount();
    signIn(account);
    const artist = await createAccount();
    const promo = await sendPromo(account.email, {}, { workspaceId: artist.workspaceId });
    expect(await keysOf(account)).toEqual([promo.key]);
    await eraseContact(promo.workspaceId, promo.contactId, artist.userId);
    await expectClosed(promo.key);
    expect(await keysOf(account)).toEqual([]);
  });

  it("keeps it when the artist merges two entries of them, or marks them not to contact", async () => {
    const account = await createAccount();
    signIn(account);
    const promo = await sendPromo(account.email);
    await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, promo.contactId));
    expect(await keysOf(account)).toEqual([promo.key]);
    await db()
      .update(campaignRecipient)
      .set({ contactId: null, mergedContactId: promo.contactId })
      .where(eq(campaignRecipient.id, promo.recipientId));
    expect(await keysOf(account)).toEqual([promo.key]);
    expect(await openListenLink(promo.key)).not.toBeNull();
  });

  it("can opt out from there, which takes everything of that artist away", async () => {
    const account = await createAccount();
    signIn(account);
    const promo = await sendPromo(account.email);
    const second = await sendPromo(
      account.email,
      {},
      { workspaceId: promo.workspaceId, reuse: { ...promo, campaignId: undefined } },
    );
    const other = await sendPromo(account.email);
    expect(await optOutSenderName(promo.key)).toBe("Nova Lights");
    // Somebody else with the same address in the bar opts nobody out.
    signIn(await createAccount());
    await optOutByListenToken(promo.key, "listening_page");
    signIn(account);
    expect((await keysOf(account)).toSorted()).toEqual(
      [promo.key, second.key, other.key].toSorted(),
    );
    await optOutByListenToken(promo.key, "listening_page");
    expect(await keysOf(account)).toEqual([other.key]);
    await expectClosed(promo.key);
    await expectClosed(second.key);
    // The email's own page stays as it was, and says that they opted out.
    expect(await openListenLink(promo.token)).not.toBeNull();
    expect(await hasOptedOut(promo.token)).toBe(true);
  });

  it("can opt out of a link whose time is over, and reads no name there", async () => {
    const account = await createAccount();
    signIn(account);
    const promo = await sendPromo(account.email, {}, { state: "expired" });
    await expectClosed(promo.key);
    await optOutByListenToken(promo.key, "listening_page");
    expect(await hasOptedOut(promo.token)).toBe(true);
  });

  it("sees one row for a promo and its follow-up, with the day of the later email", async () => {
    const account = await createAccount();
    const promo = await sendPromo(account.email, { sentAt: new Date("2026-12-20T10:00:00Z") });
    const sentAt = new Date("2026-12-27T10:00:00Z");
    await db().insert(message).values({
      workspaceId: promo.workspaceId,
      campaignRecipientId: promo.recipientId,
      kind: "follow_up",
      toAddress: account.email,
      state: "sent",
      sentAt,
    });
    const { promos } = await listSentPromos(account, 1);
    expect(promos).toHaveLength(1);
    expect(promos[0]?.sentAt).toEqual(sentAt);
  });

  it("gets an old promo at the address of then, after the artist corrected the contact", async () => {
    const account = await createAccount();
    const promo = await sendPromo(account.email);
    await db()
      .update(contact)
      .set({ email: "elsewhere@example.com", emailNormalized: "elsewhere@example.com" })
      .where(and(eq(contact.workspaceId, promo.workspaceId), eq(contact.id, promo.contactId)));
    expect(await keysOf(account)).toEqual([promo.key]);
  });

  it("sees a release as one promo, and a track that is out as out", async () => {
    const account = await createAccount();
    signIn(account);
    const release = await createReleaseFixture();
    await db()
      .update(track)
      .set({ artworkUrl: "https://images.example.com/2.jpg" })
      .where(eq(track.id, release.trackIds[1]!));
    await db().insert(message).values({
      workspaceId: release.workspaceId,
      campaignRecipientId: release.recipientId,
      toAddress: account.email,
      state: "sent",
      sentAt: new Date(),
    });
    const out = await sendPromo(account.email);
    await db()
      .update(track)
      .set({ releasedAt: new Date(), releaseDaySetAt: new Date() })
      .where(eq(track.id, out.trackId));
    const { promos } = await listSentPromos(account, 1);
    expect(promos).toEqual([
      expect.objectContaining({
        title: "Night Drive EP",
        version: null,
        isRelease: true,
        artist: "Nova Lights",
        artworkSrc: `/l/${sentKeyOf(release.linkId)}/artwork?track=${release.trackIds[1]}`,
        play: null,
        isOut: false,
      }),
      expect.objectContaining({ title: "Night Drive", isOut: true, play: null }),
    ]);
    expect(
      (await loadListeningPage(sentKeyOf(release.linkId), account.headers))?.tracks,
    ).toHaveLength(3);
  });
});

describe("what counts", () => {
  /** A visit on the page that `token` opens, with its play. */
  async function play(token: string, linkId: string, headers: Headers) {
    const at = new Date();
    const body = (events: string[], listenedMs = 0) => ({
      sid: signListenSession(linkId, at),
      visible: true,
      events,
      listenedMs,
    });
    const sid = body([]).sid;
    const send = (events: string[], seconds: number, listenedMs = 0) =>
      acceptBeacon({
        token,
        body: { ...body(events, listenedMs), sid },
        headers,
        now: new Date(at.getTime() + seconds * 1000),
      });
    await send(["page_view"], 1);
    return () => send(["play_start"], 10, 6000);
  }
  const counts = async (linkId: string) =>
    (
      await db()
        .select({ plays: listenLink.plays, sessions: listenLink.sessions })
        .from(listenLink)
        .where(eq(listenLink.id, linkId))
    )[0];

  it("one press on play is one play, also while the email's page is open", async () => {
    const account = await createAccount();
    signIn(account);
    const promo = await sendPromo(account.email);
    await play(promo.token, promo.linkId, browserHeaders());
    const press = await play(promo.key, promo.linkId, account.headers);
    expect(await press()).toBe("recorded");
    expect(await counts(promo.linkId)).toEqual({ plays: 1, sessions: 2 });
    expect((await listSentPromos(account, 1)).promos[0]).toMatchObject({
      isNew: false,
      played: true,
    });
  });

  it("somebody else's beacon counts nothing", async () => {
    const account = await createAccount();
    const promo = await sendPromo(account.email);
    signIn(await createAccount());
    const press = await play(promo.key, promo.linkId, setting.request);
    expect(await press()).toBe("ignored");
    expect(await counts(promo.linkId)).toEqual({ plays: 0, sessions: 0 });
  });

  it("the play limit, and feedback before the download, hold here too", async () => {
    const account = await createAccount();
    signIn(account);
    const promo = await sendPromo(
      account.email,
      {},
      { playLimit: 1, allowDownload: true, feedbackBeforeDownload: true },
    );
    const page = () => loadListeningPage(promo.key, account.headers);
    expect((await page())?.tracks[0].download).toBe("needs_feedback");
    await submitFeedback({
      token: promo.key,
      feedback: feedbackInputSchema.parse({ rating: "4", comment: "The break is huge." }),
      signedSessionId: null,
      headers: account.headers,
    });
    expect(await getFeedback(promo.workspaceId, promo.linkId)).toMatchObject({
      rating: 4,
      comment: "The break is huge.",
    });
    expect((await listSentPromos(account, 1)).promos[0]?.rating).toBe(4);
    expect((await page())?.tracks[0].download).toBe("ready");

    await (
      await play(promo.token, promo.linkId, browserHeaders())
    )();
    expect((await page())?.tracks[0].player).toEqual({ kind: "used_up" });
    const audio = await streamAudio(
      { token: promo.key, range: null, headers: account.headers },
      dropbox(),
    );
    expect(audio.status).toBe(404);
  });

  it("1 to 5 under the player changes nothing else of the answer", async () => {
    const account = await createAccount();
    signIn(account);
    const promo = await sendPromo(account.email);
    const rate = (rating: number) =>
      submitRating({
        token: promo.key,
        rating,
        signedSessionId: signListenSession(promo.linkId),
        headers: setting.request,
      });
    expect(await rate(2)).toEqual({ ok: true, created: true });
    await submitFeedback({
      token: promo.token,
      feedback: feedbackInputSchema.parse({ rating: "2", comment: "From the email." }),
      signedSessionId: null,
      headers: browserHeaders(),
    });
    expect(await rate(5)).toEqual({ ok: true, created: false });
    expect(await getFeedback(promo.workspaceId, promo.linkId)).toMatchObject({
      rating: 5,
      comment: "From the email.",
    });
    signIn(await createAccount());
    expect(await rate(1)).toEqual({ ok: false, error: "unavailable" });
  });

  it("an artist who sent it to themselves gets a preview that counts nothing", async () => {
    const artist = await createAccount();
    signIn(artist);
    const promo = await sendPromo(artist.email, {}, { workspaceId: artist.workspaceId });
    expect(await keysOf(artist)).toEqual([promo.key]);
    expect((await listSentPromos(artist, 1)).promos[0]).toMatchObject({
      isOwn: true,
      isNew: false,
    });
    expect((await loadListeningPage(promo.key, artist.headers))?.artistPreview).toBe(true);
    expect(
      await submitRating({
        token: promo.key,
        rating: 5,
        signedSessionId: null,
        headers: artist.headers,
      }),
    ).toEqual({ ok: false, error: "preview" });
    const press = await play(promo.key, promo.linkId, artist.headers);
    expect(await press()).toBe("ignored");
    expect(await counts(promo.linkId)).toEqual({ plays: 0, sessions: 0 });
  });
});

it("Download my data has the list, and nothing that opens a promo", async () => {
  const account = await createAccount();
  const promo = await sendPromo(account.email);
  const data = await sentPromosData(account.userId);
  expect(data).toEqual([
    expect.objectContaining({
      title: "Night Drive",
      artist: "Nova Lights",
      opened: false,
      plays: 0,
      rating: null,
    }),
  ]);
  const text = JSON.stringify(data);
  for (const secret of [promo.linkId, promo.token, promo.workspaceId, promo.contactId]) {
    expect(text).not.toContain(secret);
  }
  expect(await sentPromosData((await createAccount()).userId)).toEqual([]);
});

it("nothing that it sends may be kept for the next person at the computer", async () => {
  const account = await createAccount();
  signIn(account);
  const promo = await sendPromo(
    account.email,
    {},
    { allowDownload: true, artworkUrl: "https://images.example.com/cover.jpg" },
  );
  const image = vi.fn<Fetch>(
    async () => new Response(Uint8Array.of(1), { headers: { "content-type": "image/jpeg" } }),
  );
  const headers = account.headers;
  const grant = signDownload({ linkId: promo.linkId, trackId: null });
  const answers = [
    await streamAudio({ token: promo.key, range: null, headers }, dropbox()),
    await streamAudio({ token: promo.key, range: "bytes=0-1", headers }, dropbox()),
    await streamArtwork({ token: promo.key }, image),
    await streamDownloadFile(
      {
        token: promo.key,
        expires: String(grant.expires),
        signature: grant.signature,
        range: null,
        headers,
      },
      { fetchImpl: dropbox() },
    ),
  ];
  for (const answer of answers) {
    expect(answer.ok).toBe(true);
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
  }
  // A token's artwork stays as it was: its address is a secret.
  const byToken = await streamArtwork({ token: promo.token }, image);
  expect(byToken.headers.get("cache-control")).toBe("private, max-age=3600");
});

it("keeps the address index in use", async () => {
  const account = await createAccount();
  await sendPromo(account.email);
  const client = await getPool().connect();
  try {
    await client.query("set enable_seqscan = off");
    const { rows } = await client.query<{ "QUERY PLAN": string }>(
      `explain select id from message where lower(to_address) = lower($1) and state = 'sent'`,
      [account.email],
    );
    expect(rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain(
      "message_sent_to_address_idx",
    );
  } finally {
    client.release(true);
  }
});
