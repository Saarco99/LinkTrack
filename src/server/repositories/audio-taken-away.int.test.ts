import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createPlayableTrack,
  createRelease,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import {
  campaignRecipient,
  channelAccount,
  contact,
  listenLinkToken,
  message,
  messageTransition,
  track,
  trackAsset,
  trackAudio,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { copyAssistedMessage } from "@/server/services/assisted-queue";
import { sendNextEmail, type SendingDeps } from "@/server/services/sending";
import { markContactOptedOut } from "@/server/services/suppression";
import { removeTrackAudio } from "@/server/services/track-audio";
import { issueAssistedCopy, listAssistedQueue, markAssistedSent } from "./assisted-queue";
import {
  addRecipientChannels,
  approveMessages,
  cancelMessage,
  createCampaign,
  listCampaignRecipients,
  saveCampaignTemplate,
} from "./campaigns";
import { updateRelease } from "./releases";
import { claimNextEmail } from "./sending";
import { deleteTrackAsset } from "./track-assets";
import { replaceTrackAudio } from "./track-audio";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const APP_URL = "https://linktrack.example.com";
const NAMES = ["Mara Example", "Ines Example", "Theo Example"];

async function artist() {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await db().insert(workspaceMember).values({ workspaceId, userId: owner.id, role: "owner" });
  const accountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
  );
  return { workspaceId, userId: owner.id, accountId };
}

type Artist = Awaited<ReturnType<typeof artist>>;

async function person(workspaceId: string, name: string): Promise<string> {
  const id = randomUUID().slice(0, 8);
  const email = `dj-${id}@example.com`;
  const soundcloudUrl = `https://soundcloud.com/dj-${id}`;
  const [row] = await db()
    .insert(contact)
    .values({
      workspaceId,
      name,
      email,
      emailNormalized: email,
      soundcloudUrl,
      soundcloudUrlNormalized: soundcloudUrl,
    })
    .returning({ id: contact.id });
  if (!row) throw new Error("no contact");
  return row.id;
}

/** A campaign whose messages are approved and wait to go out. */
async function approved(
  { workspaceId, userId, accountId }: Artist,
  subject: { trackId: string } | { releaseId: string },
  contactIds: readonly string[],
  channels: readonly ("email" | "soundcloud")[],
): Promise<string> {
  const created = await createCampaign(
    workspaceId,
    {
      name: "Promo",
      ...subject,
      channelAccountId: accountId,
      linkExpiryDays: 30,
      allowDownload: false,
    },
    userId,
  );
  if (!created.ok) throw new Error(created.field);
  await addRecipientChannels(
    workspaceId,
    created.id,
    contactIds.flatMap((contactId) => channels.map((channel) => ({ contactId, channel }))),
    userId,
  );
  await saveCampaignTemplate(workspaceId, created.id, {
    subject: "New one",
    body: "Hi {{first_name}}, {{track_title}}: {{listen_link}}",
  });
  expect(await approveMessages(workspaceId, created.id, null, userId)).toEqual({
    approved: contactIds.length * channels.length,
  });
  return created.id;
}

/** One track that plays from a link, and approved messages about it. */
async function waiting(channel: "email" | "soundcloud", people = 1) {
  const who = await artist();
  const trackId = await createPlayableTrack(who.workspaceId);
  const contactIds: string[] = [];
  for (const name of NAMES.slice(0, people)) contactIds.push(await person(who.workspaceId, name));
  const campaignId = await approved(who, { trackId }, contactIds, [channel]);
  return { ...who, trackId, contactIds, campaignId };
}

/** Past every question, as if the audio had gone some other way. */
async function silence(trackId: string): Promise<void> {
  await db().delete(trackAsset).where(eq(trackAsset.trackId, trackId));
  await db().delete(trackAudio).where(eq(trackAudio.trackId, trackId));
}

/** The track is out, so its page leads to the shops. */
async function putOut(trackId: string): Promise<void> {
  const now = new Date();
  await db()
    .update(track)
    .set({ releasedAt: now, releaseDaySetAt: now, status: "released" })
    .where(eq(track.id, trackId));
}

/** Private links handed out: one for every message that left or was copied. */
const tokensOf = (workspaceId: string) =>
  db().$count(listenLinkToken, eq(listenLinkToken.workspaceId, workspaceId));

const wav = (workspaceId: string) => ({
  storageKey: `${workspaceId}/${randomUUID()}.wav`,
  originalName: "track.wav",
  contentType: "audio/wav",
  sizeBytes: 1024,
});

const aiff = (workspaceId: string) => ({
  storageKey: `${workspaceId}/${randomUUID()}.aiff`,
  originalName: "track.aiff",
  contentType: "audio/aiff",
  sizeBytes: 1024,
});

async function assetOf(trackId: string): Promise<string> {
  const [row] = await db()
    .select({ id: trackAsset.id })
    .from(trackAsset)
    .where(eq(trackAsset.trackId, trackId));
  if (!row) throw new Error("no link");
  return row.id;
}

const statesOf = async (workspaceId: string, campaignId: string) =>
  (
    await db()
      .select({ state: message.state })
      .from(message)
      .innerJoin(campaignRecipient, eq(campaignRecipient.id, message.campaignRecipientId))
      .where(
        and(eq(message.workspaceId, workspaceId), eq(campaignRecipient.campaignId, campaignId)),
      )
  ).map(({ state }) => state);

async function onlyMessage(workspaceId: string, campaignId: string) {
  const [row] = await listCampaignRecipients(workspaceId, campaignId);
  if (!row) throw new Error("no message");
  return row;
}

/** The transitions back to draft, in order. */
const holdsOf = (workspaceId: string) =>
  db()
    .select({
      from: messageTransition.fromState,
      to: messageTransition.toState,
      actor: messageTransition.actorKind,
    })
    .from(messageTransition)
    .where(
      and(
        eq(messageTransition.workspaceId, workspaceId),
        eq(messageTransition.reason, "nothing_to_play"),
      ),
    )
    .orderBy(asc(messageTransition.createdAt));

/** A mail server that takes everything. */
function mailServer() {
  const sent: string[] = [];
  let clock = Date.now() + 1000;
  const deps: SendingDeps = {
    now: () => new Date(clock),
    random: () => 0,
    appUrl: APP_URL,
    adapterFor: () => ({
      channel: "email",
      mode: "automatic",
      send: async ({ messageId }) => {
        sent.push(messageId);
        return { kind: "sent", providerMessageId: `<${messageId}@example.com>` };
      },
    }),
  };
  return { deps, sent, later: () => (clock += 60 * 60 * 1000) };
}

describe("an approved email whose track lost its audio", () => {
  it("is not sent: it is a draft again, says why, and goes out once after a new approval", async () => {
    const { workspaceId, accountId, userId, trackId, campaignId } = await waiting("email");
    await silence(trackId);
    const { deps, sent, later } = mailServer();

    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "continue" });
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
    expect(sent).toEqual([]);
    expect(await onlyMessage(workspaceId, campaignId)).toMatchObject({
      state: "draft",
      errorCode: "nothing_to_play",
      approvedAt: null,
      sendAfter: null,
    });
    expect(await tokensOf(workspaceId)).toBe(0);
    expect(await holdsOf(workspaceId)).toEqual([{ from: "queued", to: "draft", actor: "worker" }]);

    // Nothing can be approved while there is nothing to play.
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 0 });
    await replaceTrackAudio(workspaceId, trackId, wav(workspaceId), null);
    // The audio alone sends nothing: the artist approves again.
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 1 });
    expect(await onlyMessage(workspaceId, campaignId)).toMatchObject({
      state: "queued",
      errorCode: null,
    });
    later();
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    later();
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
    expect(sent).toHaveLength(1);
  });

  it("does not make the next email wait", async () => {
    const { workspaceId, accountId, trackId } = await waiting("email");
    const account = () =>
      db()
        .select({ next: channelAccount.nextSendAt })
        .from(channelAccount)
        .where(eq(channelAccount.id, accountId));
    const before = await account();
    await silence(trackId);
    expect(await claimNextEmail(workspaceId, accountId)).toEqual({ kind: "skipped" });
    expect(await account()).toEqual(before);
  });

  it("goes back once when two workers look at the same moment", async () => {
    const { workspaceId, accountId, trackId, campaignId } = await waiting("email");
    await silence(trackId);
    const kinds = await Promise.all(
      Array.from({ length: 4 }, async () => (await claimNextEmail(workspaceId, accountId)).kind),
    );
    expect(kinds.filter((kind) => kind === "skipped")).toHaveLength(1);
    expect(kinds).not.toContain("claimed");
    expect(await holdsOf(workspaceId)).toHaveLength(1);
    expect(await statesOf(workspaceId, campaignId)).toEqual(["draft"]);
  });

  it("waits for its turn, so audio that comes back in time changes nothing", async () => {
    const { workspaceId, accountId, trackId, campaignId } = await waiting("email", 2);
    await silence(trackId);
    expect(await statesOf(workspaceId, campaignId)).toEqual(["queued", "queued"]);
    await replaceTrackAudio(workspaceId, trackId, wav(workspaceId), null);
    expect(await claimNextEmail(workspaceId, accountId)).toMatchObject({ kind: "claimed" });
    expect(await holdsOf(workspaceId)).toEqual([]);
  });

  it("is still sent when the track is out: its page leads to the shops", async () => {
    const { workspaceId, accountId, trackId } = await waiting("email");
    await silence(trackId);
    await putOut(trackId);
    expect(await claimNextEmail(workspaceId, accountId)).toMatchObject({ kind: "claimed" });
  });

  it("leaves the emails of another artist alone", async () => {
    const mine = await waiting("email");
    const theirs = await waiting("email");
    await silence(mine.trackId);
    expect(await claimNextEmail(theirs.workspaceId, theirs.accountId)).toMatchObject({
      kind: "claimed",
    });
    expect(await claimNextEmail(mine.workspaceId, mine.accountId)).toEqual({ kind: "skipped" });
  });
});

describe("an approved message by hand whose track lost its audio", () => {
  it("is not copied: it leaves the list, is a draft again and says why", async () => {
    const { workspaceId, trackId, campaignId } = await waiting("soundcloud");
    const { messageId } = await onlyMessage(workspaceId, campaignId);
    await silence(trackId);

    const answers = await Promise.all([
      copyAssistedMessage(workspaceId, messageId, { appUrl: APP_URL }),
      copyAssistedMessage(workspaceId, messageId, { appUrl: APP_URL }),
    ]);
    expect(answers).toContainEqual({ ok: false, error: "nothing_to_play" });
    expect(answers).toContainEqual({ ok: false, error: "not_waiting" });
    expect(await listAssistedQueue(workspaceId)).toEqual([]);
    expect(await onlyMessage(workspaceId, campaignId)).toMatchObject({
      state: "draft",
      errorCode: "nothing_to_play",
    });
    expect(await tokensOf(workspaceId)).toBe(0);
    expect(await holdsOf(workspaceId)).toEqual([
      { from: "awaiting_manual", to: "draft", actor: "system" },
    ]);
  });

  it("stays when it was copied before: it may be with them already", async () => {
    const { workspaceId, userId, trackId, campaignId } = await waiting("soundcloud");
    const { messageId } = await onlyMessage(workspaceId, campaignId);
    expect(await issueAssistedCopy(workspaceId, messageId)).toMatchObject({ ok: true });
    await silence(trackId);

    expect(await issueAssistedCopy(workspaceId, messageId)).toEqual({
      ok: false,
      error: "audio_gone",
    });
    expect(await statesOf(workspaceId, campaignId)).toEqual(["awaiting_manual"]);
    expect(await markAssistedSent(workspaceId, messageId, userId)).toEqual({ ok: true });
  });
});

describe("a release with approved messages", () => {
  async function releaseWaiting() {
    const who = await artist();
    const first = await createPlayableTrack(who.workspaceId, "Night Drive");
    const second = await createPlayableTrack(who.workspaceId, "Slow Tide");
    const releaseId = await createRelease(who.workspaceId, [first, second]);
    // Both get it twice, by email and by hand: still two people.
    const contactIds = [
      await person(who.workspaceId, "Mara Example"),
      await person(who.workspaceId, "Theo Example"),
    ];
    const campaignId = await approved(who, { releaseId }, contactIds, ["email", "soundcloud"]);
    return { ...who, first, second, releaseId, campaignId };
  }

  it("asks before a track without audio is added, and names the people and the track", async () => {
    const { workspaceId, first, second, releaseId } = await releaseWaiting();
    const silent = await createTrack(workspaceId, "Glass Harbour");
    const input = { title: "Night Drive EP", trackIds: [first, second, silent] };

    expect(await updateRelease(workspaceId, releaseId, input)).toEqual({
      ok: false,
      error: "people_wait",
      people: 2,
      silent: ["Glass Harbour"],
    });
    // A yes to fewer people than there are now is not a yes.
    expect(await updateRelease(workspaceId, releaseId, input, 1)).toMatchObject({ people: 2 });
    expect(await updateRelease(workspaceId, releaseId, input, 2)).toMatchObject({ ok: true });
    // Already on it, so there is nothing new to ask.
    expect(
      await updateRelease(workspaceId, releaseId, { ...input, title: "Harbour EP" }),
    ).toMatchObject({ ok: true });
  });

  it("does not ask about a track that plays or is out, or when nobody waits", async () => {
    const { workspaceId, first, second, releaseId } = await releaseWaiting();
    const plays = await createPlayableTrack(workspaceId, "Low Sun");
    const out = await createTrack(workspaceId, "Last Ferry");
    await putOut(out);
    const all = { title: "Night Drive EP", trackIds: [first, second, plays, out] };
    expect(await updateRelease(workspaceId, releaseId, all)).toMatchObject({ ok: true });

    const quiet = await createRelease(workspaceId, [first, second], "Quiet EP");
    const silent = await createTrack(workspaceId, "Glass Harbour");
    expect(
      await updateRelease(workspaceId, quiet, { title: "Quiet EP", trackIds: [first, silent] }),
    ).toMatchObject({ ok: true });
  });

  it("sends nothing while one of its tracks has nothing to play", async () => {
    const { workspaceId, accountId, second, campaignId } = await releaseWaiting();
    // The question counts people of the release too, once each.
    expect(await deleteTrackAsset(workspaceId, await assetOf(second))).toEqual({
      ok: false,
      error: "people_wait",
      people: 2,
    });
    expect(await deleteTrackAsset(workspaceId, await assetOf(second), 2)).toEqual({ ok: true });

    const kinds = [];
    for (let turn = 0; turn < 3; turn++) {
      kinds.push((await claimNextEmail(workspaceId, accountId)).kind);
    }
    expect(kinds).toEqual(["skipped", "skipped", "idle"]);
    for (const { messageId } of await listAssistedQueue(workspaceId)) {
      expect(await issueAssistedCopy(workspaceId, messageId)).toEqual({
        ok: false,
        error: "nothing_to_play",
      });
    }
    expect(new Set(await statesOf(workspaceId, campaignId))).toEqual(new Set(["draft"]));
  });
});

describe("taking away the last audio of a track", () => {
  it("asks first while messages wait, and removes nothing until then", async () => {
    const { workspaceId, trackId } = await waiting("email", 3);
    const link = await assetOf(trackId);
    await replaceTrackAudio(workspaceId, trackId, wav(workspaceId), null);

    // The file still plays, so the link can go.
    expect(await deleteTrackAsset(workspaceId, link)).toEqual({ ok: true });
    const asks = { ok: false, error: "people_wait", people: 3 };
    expect(await removeTrackAudio(workspaceId, trackId)).toEqual(asks);
    expect(await removeTrackAudio(workspaceId, trackId, 2)).toEqual(asks);
    expect(await db().$count(trackAudio, eq(trackAudio.trackId, trackId))).toBe(1);
    expect(await removeTrackAudio(workspaceId, trackId, 3)).toEqual({ ok: true });
    expect(await db().$count(trackAudio, eq(trackAudio.trackId, trackId))).toBe(0);
    expect(await removeTrackAudio(workspaceId, trackId, 3)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("asks for one of the two when a file and a link go at the same moment", async () => {
    const { workspaceId, trackId } = await waiting("email");
    const link = await assetOf(trackId);
    await replaceTrackAudio(workspaceId, trackId, wav(workspaceId), null);
    const answers = await Promise.all([
      removeTrackAudio(workspaceId, trackId),
      deleteTrackAsset(workspaceId, link),
    ]);
    expect(answers).toContainEqual({ ok: true });
    expect(answers).toContainEqual({ ok: false, error: "people_wait", people: 1 });
  });

  it("counts the message that is being sent right now", async () => {
    const { workspaceId, accountId, trackId } = await waiting("email");
    expect(await claimNextEmail(workspaceId, accountId)).toMatchObject({ kind: "claimed" });
    expect(await deleteTrackAsset(workspaceId, await assetOf(trackId))).toEqual({
      ok: false,
      error: "people_wait",
      people: 1,
    });
  });

  it("does not count people who will not get a message", async () => {
    const { workspaceId, userId, trackId, campaignId, contactIds } = await waiting("email", 3);
    const [mara, ines] = contactIds;
    if (!mara || !ines) throw new Error("no people");
    // One opted out and one message was cancelled, so one person is left.
    await markContactOptedOut(workspaceId, mara, userId);
    const rows = await listCampaignRecipients(workspaceId, campaignId);
    const toInes = rows.find((row) => row.contactId === ines)?.messageId ?? "";
    expect(await cancelMessage(workspaceId, toInes, userId)).toBe(true);
    expect(await deleteTrackAsset(workspaceId, await assetOf(trackId))).toMatchObject({
      people: 1,
    });
  });

  it("does not ask when nobody waits, or when the track is out", async () => {
    const { workspaceId } = await artist();
    const alone = await createPlayableTrack(workspaceId);
    expect(await deleteTrackAsset(workspaceId, await assetOf(alone))).toEqual({ ok: true });

    const out = await waiting("soundcloud");
    await putOut(out.trackId);
    expect(await deleteTrackAsset(out.workspaceId, await assetOf(out.trackId))).toEqual({
      ok: true,
    });
  });
});

describe("replacing a file by another one", () => {
  it("sends nothing back to draft, also while the new one is being prepared", async () => {
    const { workspaceId, accountId, trackId, campaignId } = await waiting("email", 2);
    await silence(trackId);
    await replaceTrackAudio(workspaceId, trackId, wav(workspaceId), null);
    // An AIFF has no copy to play until the worker has made it.
    expect(await replaceTrackAudio(workspaceId, trackId, aiff(workspaceId), null)).toMatchObject({
      replacedKeys: expect.any(Array) as string[],
    });
    expect(await claimNextEmail(workspaceId, accountId)).toMatchObject({ kind: "claimed" });
    expect(await holdsOf(workspaceId)).toEqual([]);

    // Once the worker gives up on it, nobody can hear it.
    await db()
      .update(trackAudio)
      .set({ streamFailedAt: new Date() })
      .where(eq(trackAudio.trackId, trackId));
    const next = await claimNextEmail(workspaceId, accountId, {
      now: new Date(Date.now() + 60 * 60 * 1000),
    });
    expect(next).toEqual({ kind: "skipped" });
    expect(await statesOf(workspaceId, campaignId)).toContain("draft");
  });

  it("never shows the send job a track between the old file and the new one", async () => {
    const { workspaceId, accountId, trackId } = await waiting("email", 3);
    await silence(trackId);
    await replaceTrackAudio(workspaceId, trackId, wav(workspaceId), null);
    let going = true;
    const replacing = (async () => {
      while (going) await replaceTrackAudio(workspaceId, trackId, wav(workspaceId), null);
    })();
    const kinds = [];
    try {
      for (let turn = 0; turn < 3; turn++) {
        const now = new Date(Date.now() + turn * 60 * 60 * 1000);
        kinds.push((await claimNextEmail(workspaceId, accountId, { now })).kind);
      }
    } finally {
      going = false;
      await replacing;
    }
    expect(kinds).toEqual(["claimed", "claimed", "claimed"]);
    expect(await holdsOf(workspaceId)).toEqual([]);
  });
});
