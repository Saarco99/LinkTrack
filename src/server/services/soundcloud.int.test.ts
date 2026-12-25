import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  FAKE_SOUNDCLOUD_CLIENT_ID,
  FAKE_SOUNDCLOUD_CLIENT_SECRET,
  startFakeSoundCloud,
  type FakeSoundCloud,
} from "@tests/support/fake-soundcloud";
import { soundCloudEndpoints, type SoundCloudClient } from "@/server/channels/soundcloud-api";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import { createKeyring } from "@/server/crypto/keyring";
import { db } from "@/server/db/client";
import {
  auditLog,
  contact,
  session,
  soundcloudCheck,
  soundcloudConnection,
  soundcloudSignal,
  soundcloudTrackResult,
  track,
  trackAsset,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { eraseContact, updateContact } from "@/server/repositories/contacts";
import {
  contactSoundCloudFacts,
  getSoundCloudCheck,
  getSoundCloudConnection,
  purgeExpiredSoundCloudChecks,
  requestSoundCloudCheck,
  soundCloudProfileCoverage,
  trackSoundCloudFacts,
} from "@/server/repositories/soundcloud";
import { rotateEncryptionKey } from "./key-rotation";
import { runNextSoundCloudCheck } from "./soundcloud-check";
import {
  beginSoundCloudConnect,
  disconnectSoundCloud,
  finishSoundCloudConnect,
} from "./soundcloud-connect";
import { markContactOptedOut } from "./suppression";

// No real SoundCloud calls, ever: a fake SoundCloud on this machine answers.
// Fictional people only (CLAUDE.md §9).

const REDIRECT_URI = "http://localhost:3000/api/soundcloud/callback";
let soundcloud: FakeSoundCloud;
let client: SoundCloudClient;
const sleeps: number[] = [];
const deps = () => ({ client, sleep: async (ms: number) => void sleeps.push(ms) });

beforeAll(async () => {
  soundcloud = await startFakeSoundCloud();
  client = {
    clientId: FAKE_SOUNDCLOUD_CLIENT_ID,
    clientSecret: FAKE_SOUNDCLOUD_CLIENT_SECRET,
    endpoints: soundCloudEndpoints(soundcloud.url),
    fetch: (input, init) => fetch(input, init),
  };
});
afterAll(() => soundcloud.close());
beforeEach(() => {
  sleeps.length = 0;
  Object.assign(soundcloud.options, {
    consent: "allow",
    followers: [],
    tracks: {},
    rateLimits: 0,
    retryAfterSeconds: 1,
    accessLifetime: 3600,
  });
});

interface Member {
  workspaceId: string;
  userId: string;
  sessionId: string;
}

async function member(): Promise<Member> {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await db().insert(workspaceMember).values({ workspaceId, userId: owner.id, role: "owner" });
  const [row] = await db()
    .insert(session)
    .values({
      userId: owner.id,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    .returning({ id: session.id });
  if (!row) throw new Error("no session");
  return { workspaceId, userId: owner.id, sessionId: row.id };
}

async function addContact(workspaceId: string, name: string, permalink: string) {
  const url = `https://soundcloud.com/${permalink}`;
  const [row] = await db()
    .insert(contact)
    .values({ workspaceId, name, soundcloudUrl: url, soundcloudUrlNormalized: url })
    .returning({ id: contact.id });
  if (!row) throw new Error("no contact");
  return row.id;
}

async function addTrack(
  workspaceId: string,
  title: string,
  soundcloudTrackId: string,
  url: string,
) {
  const [row] = await db().insert(track).values({ workspaceId, title }).returning({ id: track.id });
  if (!row) throw new Error("no track");
  await db()
    .insert(trackAsset)
    .values({
      workspaceId,
      trackId: row.id,
      kind: url.includes("/s-") ? "soundcloud_secret" : "soundcloud_public",
      purpose: "stream",
      urlEncrypted: encrypt("asset-url", url),
      urlDisplay: "soundcloud.com/…",
      soundcloudTrackId,
      isPrimary: true,
    });
  return row.id;
}

async function connect(who: Member) {
  const start = beginSoundCloudConnect(client, { ...who, redirectUri: REDIRECT_URI });
  const consent = await fetch(start.url, { redirect: "manual" });
  const back = new URL(consent.headers.get("location") ?? "");
  return finishSoundCloudConnect(client, {
    query: back.searchParams,
    cookie: start.cookie,
    member: who,
    redirectUri: REDIRECT_URI,
  });
}

async function checkIdOf(workspaceId: string) {
  const [row] = await db()
    .select({ id: soundcloudCheck.id })
    .from(soundcloudCheck)
    .where(eq(soundcloudCheck.workspaceId, workspaceId));
  return row?.id;
}

async function runCheck(workspaceId: string) {
  const checkId = await checkIdOf(workspaceId);
  if (!checkId) throw new Error("no check queued");
  return runNextSoundCloudCheck({ ...deps(), checkId });
}

async function connectionRow(workspaceId: string) {
  const [row] = await db()
    .select()
    .from(soundcloudConnection)
    .where(eq(soundcloudConnection.workspaceId, workspaceId));
  return row;
}

describe("contacts a check can match", () => {
  it("counts this workspace's active contacts with a SoundCloud profile, out of all of them", async () => {
    const mine = await member();
    const other = await member();
    expect(await soundCloudProfileCoverage(mine.workspaceId)).toEqual({ withProfile: 0, total: 0 });
    await addContact(mine.workspaceId, "Theo Example", "dj_theo");
    await addContact(mine.workspaceId, "Ines Example", "ines-example");
    await db().insert(contact).values({ workspaceId: mine.workspaceId, name: "Mo Example" });
    await db()
      .insert(contact)
      .values({ workspaceId: mine.workspaceId, name: "Old Example", archivedAt: new Date() });
    await db()
      .insert(contact)
      .values({ workspaceId: mine.workspaceId, name: "Sample Example", isSample: true });
    await addContact(other.workspaceId, "Elsewhere Example", "elsewhere");

    expect(await soundCloudProfileCoverage(mine.workspaceId)).toEqual({ withProfile: 2, total: 3 });
    expect(await soundCloudProfileCoverage(other.workspaceId)).toEqual({
      withProfile: 1,
      total: 1,
    });
  });
});

describe("Connect SoundCloud", () => {
  it("stores the tokens encrypted and queues a first check for this session", async () => {
    const who = await member();
    expect(await connect(who)).toEqual({ ok: true, workspaceId: who.workspaceId });
    expect(soundcloud.lastAuthorize?.get("code_challenge_method")).toBe("S256");
    expect(soundcloud.lastAuthorize?.has("scope")).toBe(false);

    const row = await connectionRow(who.workspaceId);
    const token = soundcloud.refreshTokens.at(-1) ?? "";
    expect(row?.tokensEncrypted).not.toContain(token);
    expect(JSON.parse(decrypt("credentials", row?.tokensEncrypted ?? ""))).toMatchObject({
      refreshToken: token,
    });
    expect(await getSoundCloudConnection(who.workspaceId)).toEqual({
      status: "connected",
      username: "Nova Lights",
      profileUrl: "https://soundcloud.com/nova-lights",
      checkRequestedAt: expect.any(Date),
    });
    expect(JSON.stringify(await getSoundCloudConnection(who.workspaceId))).not.toContain(token);
    expect(await getSoundCloudCheck(who.workspaceId, who.sessionId)).toMatchObject({
      state: "queued",
    });
  });

  it("refuses an answer meant for another member, and a cancelled consent", async () => {
    const who = await member();
    const other = await member();
    const start = beginSoundCloudConnect(client, { ...who, redirectUri: REDIRECT_URI });
    const consent = await fetch(start.url, { redirect: "manual" });
    const back = new URL(consent.headers.get("location") ?? "");
    expect(
      await finishSoundCloudConnect(client, {
        query: back.searchParams,
        cookie: start.cookie,
        member: other,
        redirectUri: REDIRECT_URI,
      }),
    ).toEqual({ ok: false, error: "mismatch" });
    soundcloud.options.consent = "deny";
    expect(await connect(who)).toEqual({ ok: false, error: "cancelled" });
    expect(await getSoundCloudConnection(who.workspaceId)).toBeNull();
  });
});

describe("a check", () => {
  it("keeps facts about the artist's own contacts only, and totals for the rest", async () => {
    const who = await member();
    const theo = await addContact(who.workspaceId, "Theo Example", "dj_theo");
    const ines = await addContact(who.workspaceId, "Ines Example", "ines-example");
    const optedOut = await addContact(who.workspaceId, "Former Fan", "former-fan");
    await markContactOptedOut(who.workspaceId, optedOut, who.userId);
    const nightDrive = await addTrack(
      who.workspaceId,
      "Night Drive",
      "501",
      "https://soundcloud.com/nova-lights/night-drive/s-SeCrEt1",
    );
    const sunrise = await addTrack(
      who.workspaceId,
      "Sunrise",
      "502",
      "https://soundcloud.com/nova-lights/sunrise",
    );
    const removed = await addTrack(
      who.workspaceId,
      "Removed",
      "503",
      "https://soundcloud.com/nova-lights/removed",
    );
    Object.assign(soundcloud.options, {
      followers: ["DJ_Theo", "a-stranger", "former-fan"],
      tracks: {
        "501": {
          sharing: "private",
          path: "nova-lights/night-drive",
          secretToken: "s-SeCrEt1",
          likes: ["dj_theo", "a-stranger"],
          reposts: [],
          comments: ["ines-example", "former-fan"],
        },
        "502": {
          sharing: "public",
          path: "nova-lights/sunrise",
          likes: [],
          reposts: ["ines-example"],
          comments: [],
        },
      },
    });
    await connect(who);
    expect(await runCheck(who.workspaceId)).toBe("done");

    expect(await getSoundCloudCheck(who.workspaceId, who.sessionId)).toMatchObject({
      state: "done",
      problem: null,
      followers: 43,
      contactsFollowing: 1,
      contactsOnTracks: 2,
    });
    const signals = await db()
      .select({
        contactId: soundcloudSignal.contactId,
        trackId: soundcloudSignal.trackId,
        kind: soundcloudSignal.kind,
      })
      .from(soundcloudSignal)
      .where(eq(soundcloudSignal.workspaceId, who.workspaceId));
    expect(signals).toEqual(
      expect.arrayContaining([
        { contactId: theo, trackId: null, kind: "follows" },
        { contactId: theo, trackId: nightDrive, kind: "liked" },
        { contactId: ines, trackId: nightDrive, kind: "commented" },
        { contactId: ines, trackId: sunrise, kind: "reposted" },
      ]),
    );
    expect(signals).toHaveLength(4);

    const night = await trackSoundCloudFacts(who.workspaceId, who.sessionId, nightDrive);
    expect(night).toMatchObject({
      state: "ok",
      likes: 5,
      comments: 2,
      // A private track is credited with the profile, never its secret link.
      sourceUrl: "https://soundcloud.com/nova-lights",
    });
    expect((await trackSoundCloudFacts(who.workspaceId, who.sessionId, sunrise))?.sourceUrl).toBe(
      "https://soundcloud.com/nova-lights/sunrise",
    );
    expect(await trackSoundCloudFacts(who.workspaceId, who.sessionId, removed)).toMatchObject({
      state: "gone",
    });
    expect(
      (await contactSoundCloudFacts(who.workspaceId, who.sessionId, ines))?.facts.map(
        (fact) => fact.kind,
      ),
    ).toEqual(["reposted", "commented"]);

    // Only reads, and lists SoundCloud said were empty are not asked for.
    expect(
      soundcloud.requests.filter((r) => r.startsWith("POST /") && r !== "POST /oauth/token"),
    ).toEqual([]);
    expect(soundcloud.requests).not.toContain("GET /tracks/soundcloud:tracks:501/reposters");
    // Another session of the same workspace sees nothing.
    const elsewhere = randomUUID();
    expect(await getSoundCloudCheck(who.workspaceId, elsewhere)).toBeNull();
    expect(await contactSoundCloudFacts(who.workspaceId, elsewhere, ines)).toBeNull();
  });

  it("goes with the contact when the contact is erased", async () => {
    const who = await member();
    const theo = await addContact(who.workspaceId, "Theo Example", "dj_theo");
    soundcloud.options.followers = ["dj_theo"];
    await connect(who);
    await runCheck(who.workspaceId);
    expect(await eraseContact(who.workspaceId, theo, who.userId)).toBe(true);
    expect(
      await db()
        .select()
        .from(soundcloudSignal)
        .where(eq(soundcloudSignal.workspaceId, who.workspaceId)),
    ).toEqual([]);
  });

  it("forgets a contact's facts when their SoundCloud profile changes", async () => {
    const who = await member();
    const theo = await addContact(who.workspaceId, "Theo Example", "dj_theo");
    soundcloud.options.followers = ["dj_theo"];
    await connect(who);
    await runCheck(who.workspaceId);
    const same = {
      name: "Theo Example",
      alias: null,
      role: "dj",
      email: null,
      emailNormalized: null,
      soundcloudUrl: "https://soundcloud.com/dj_theo",
      soundcloudUrlNormalized: "https://soundcloud.com/dj_theo",
      trackstackInboxUrl: null,
      instagramHandle: null,
      whatsappNumber: null,
      country: null,
      timezone: null,
      genres: [],
      tags: [],
      tier: null,
      preferredChannel: null,
      labelDemoPolicy: null,
      notes: "Met at a festival",
      doNotContact: false,
    } as const;
    const facts = () => contactSoundCloudFacts(who.workspaceId, who.sessionId, theo);
    await updateContact(who.workspaceId, theo, { ...same, genres: [], tags: [] }, who.userId);
    expect((await facts())?.facts).toHaveLength(1);
    const moved = "https://soundcloud.com/theo_new";
    await updateContact(
      who.workspaceId,
      theo,
      {
        ...same,
        genres: [],
        tags: [],
        soundcloudUrl: moved,
        soundcloudUrlNormalized: moved,
      },
      who.userId,
    );
    expect((await facts())?.facts).toEqual([]);
  });

  it("goes at sign-out and after 12 hours", async () => {
    const who = await member();
    await connect(who);
    await runCheck(who.workspaceId);
    await db().delete(session).where(eq(session.id, who.sessionId));
    expect(await checkIdOf(who.workspaceId)).toBeUndefined();

    const again = await member();
    await connect(again);
    await runCheck(again.workspaceId);
    await purgeExpiredSoundCloudChecks(new Date(Date.now() + 13 * 3600_000));
    expect(await checkIdOf(again.workspaceId)).toBeUndefined();
  });

  it("refreshes an expired access once and stores the next tokens", async () => {
    const who = await member();
    soundcloud.options.accessLifetime = 60;
    await connect(who);
    const first = soundcloud.refreshTokens.at(-1);
    expect(await runCheck(who.workspaceId)).toBe("done");
    const stored = JSON.parse(
      decrypt("credentials", (await connectionRow(who.workspaceId))?.tokensEncrypted ?? ""),
    ) as { refreshToken: string };
    expect(stored.refreshToken).not.toBe(first);
    expect(stored.refreshToken).toBe(soundcloud.refreshTokens.at(-1));
  });

  it("waits out a short rate limit and stops plainly at a long one", async () => {
    const who = await member();
    await connect(who);
    soundcloud.options.rateLimits = 1;
    soundcloud.options.retryAfterSeconds = 5;
    expect(await runCheck(who.workspaceId)).toBe("done");
    expect(sleeps).toContain(5000);

    const other = await member();
    await connect(other);
    soundcloud.options.rateLimits = 1;
    soundcloud.options.retryAfterSeconds = 3600;
    expect(await runCheck(other.workspaceId)).toBe("failed");
    expect(await getSoundCloudCheck(other.workspaceId, other.sessionId)).toMatchObject({
      state: "failed",
      problem: "rate_limited",
    });
  });

  it("forgets everything when SoundCloud withdrew the access", async () => {
    const who = await member();
    await addContact(who.workspaceId, "Theo Example", "dj_theo");
    soundcloud.options.followers = ["dj_theo"];
    await connect(who);
    await runCheck(who.workspaceId);
    soundcloud.revokeAll();
    await db()
      .update(soundcloudConnection)
      .set({ checkRequestedAt: null })
      .where(eq(soundcloudConnection.workspaceId, who.workspaceId));
    expect(await requestSoundCloudCheck(who.workspaceId, who.sessionId)).toMatchObject({
      ok: true,
    });
    expect(await runCheck(who.workspaceId)).toBe("revoked");
    expect(await connectionRow(who.workspaceId)).toMatchObject({
      status: "revoked",
      tokensEncrypted: null,
      username: null,
    });
    expect(await checkIdOf(who.workspaceId)).toBeUndefined();
  });
});

describe("Check now", () => {
  it("waits 15 minutes between two checks", async () => {
    const who = await member();
    await connect(who);
    const result = await requestSoundCloudCheck(who.workspaceId, who.sessionId);
    expect(result).toMatchObject({ ok: false, error: "cooldown" });
    expect(
      await requestSoundCloudCheck(
        who.workspaceId,
        who.sessionId,
        new Date(Date.now() + 16 * 60_000),
      ),
    ).toMatchObject({ ok: true });
  });
});

describe("Disconnect", () => {
  it("deletes the tokens and every result, then ends the access at SoundCloud", async () => {
    const who = await member();
    soundcloud.options.followers = ["dj_theo"];
    await addContact(who.workspaceId, "Theo Example", "dj_theo");
    await connect(who);
    await runCheck(who.workspaceId);
    const before = soundcloud.disconnected;
    expect(await disconnectSoundCloud(who.workspaceId, who.userId, client)).toEqual({
      ok: true,
      endedAtSoundCloud: true,
    });
    expect(soundcloud.disconnected).toBe(before + 1);
    expect(await connectionRow(who.workspaceId)).toBeUndefined();
    for (const table of [soundcloudCheck, soundcloudSignal, soundcloudTrackResult]) {
      expect(await db().select().from(table).where(eq(table.workspaceId, who.workspaceId))).toEqual(
        [],
      );
    }
    const audit = await db()
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(and(eq(auditLog.workspaceId, who.workspaceId)));
    expect(audit.map((row) => row.action)).toEqual([
      "soundcloud.connected",
      "soundcloud.disconnected",
    ]);
  });

  it("is re-encrypted by key rotation", async () => {
    const who = await member();
    await connect(who);
    const token = soundcloud.refreshTokens.at(-1);
    // A rotation visits every row in the database, and the files that ran before
    // left theirs under the suite's key. Under a key of its own, this row is
    // the only one with work to do, however much the suite grows.
    const oldKey = Buffer.alloc(32, 79).toString("base64");
    const newKey = Buffer.alloc(32, 78).toString("base64");
    const stored = await connectionRow(who.workspaceId);
    await db()
      .update(soundcloudConnection)
      .set({
        tokensEncrypted: encrypt(
          "credentials",
          decrypt("credentials", stored?.tokensEncrypted ?? ""),
          createKeyring(oldKey),
        ),
      })
      .where(eq(soundcloudConnection.workspaceId, who.workspaceId));

    const report = await rotateEncryptionKey({ ring: createKeyring(newKey, [oldKey]) });
    expect(report.byWorkspace.get(who.workspaceId)).toEqual({
      reEncrypted: 1,
      merged: 0,
      failed: 0,
    });
    const row = await connectionRow(who.workspaceId);
    expect(
      JSON.parse(decrypt("credentials", row?.tokensEncrypted ?? "", createKeyring(newKey, []))),
    ).toMatchObject({ refreshToken: token });
  });
});
