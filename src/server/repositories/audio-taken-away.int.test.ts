import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createPlayableTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import {
  campaignRecipient,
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
import { issueAssistedCopy, listAssistedQueue, markAssistedSent } from "./assisted-queue";
import {
  addRecipientChannels,
  approveMessages,
  createCampaign,
  listCampaignRecipients,
  saveCampaignTemplate,
} from "./campaigns";
import { claimNextEmail } from "./sending";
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
