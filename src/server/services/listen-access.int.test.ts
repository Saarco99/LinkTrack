import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createChannelAccount, createWorkspace } from "@tests/integration/fixtures";
import {
  browserHeaders,
  createListenFixture,
  memberHeaders,
  SOUNDCLOUD_SECRET_URL,
  type ListenFixture,
} from "@tests/integration/listening-fixtures";
import { aiffFrom, flacFrom } from "@tests/marks/generated-formats";
import { noiseWav } from "@tests/marks/generated-sound";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { contact, feedback, listenLink, trackAudio, user } from "@/server/db/schema";
import { leadingId3Size, readRiffChunks } from "@/server/domain/audio-tags";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import {
  addRecipients,
  createCampaign,
  listCampaignRecipients,
  updateRecipientAccess,
} from "@/server/repositories/campaigns";
import { getFeedback } from "@/server/repositories/listen-links";
import {
  getTrackAudio,
  markStreamCopyFailed,
  saveStreamCopy,
} from "@/server/repositories/track-audio";
import { newStorageKey, uploadPath } from "@/server/storage/uploads";
import {
  acceptBeacon,
  loadListeningPage,
  startDownload,
  submitFeedback,
  submitWillPlay,
} from "./listening";
import { streamAudio, streamDownloadFile, type Fetch } from "./listening-media";
import { loadCatalogPage, streamCatalogAudio } from "./catalog-page";
import { catalogLinkForDelivery, saveCatalogSettings } from "./catalog";
import { uploadTrackAudio } from "./track-audio";

// Fictional people and example.com addresses only (CLAUDE.md §9).

afterAll(async () => {
  await rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true });
});

function bodyOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

/** A visit: the page's signed session, and a beacon sender for it. */
function visit(fixture: ListenFixture, renderedAt = new Date()) {
  const sid = signListenSession(fixture.linkId, renderedAt);
  // A play start comes with the more than five seconds that make it a play.
  const send = (events: string[], secondsLater = 10, listenedMs = 6000) =>
    acceptBeacon({
      token: fixture.token,
      body: {
        sid,
        visible: true,
        events,
        listenedMs: events.includes("play_start") ? listenedMs : 0,
      },
      headers: browserHeaders(),
      now: new Date(renderedAt.getTime() + secondsLater * 1000),
    });
  return { sid, send };
}

const FROM_DROPBOX = Uint8Array.of(1, 2, 3);

function fakeDropbox() {
  return vi.fn<Fetch>(async () => {
    const response = new Response(FROM_DROPBOX, {
      status: 200,
      headers: { "content-type": "audio/mpeg" },
    });
    Object.defineProperty(response, "url", {
      value: "https://uc1.dl.dropboxusercontent.com/cd/0/inline/x",
    });
    return response;
  });
}

async function downloadOf(fixture: ListenFixture, range: string | null = null) {
  const started = await startDownload({
    token: fixture.token,
    signedSessionId: null,
    headers: browserHeaders(),
  });
  if (!started.ok) throw new Error("expected a download");
  const location = new URL(started.location, "http://localhost:3000");
  return streamDownloadFile({
    token: fixture.token,
    expires: location.searchParams.get("expires"),
    signature: location.searchParams.get("signature"),
    range,
    tagComment: "Unreleased promo. Please do not share.",
  });
}

describe("feedback before download", () => {
  it("unlocks the download only once a rating and a comment are in", async () => {
    const fixture = await createListenFixture({
      allowDownload: true,
      feedbackBeforeDownload: true,
    });
    const page = () => loadListeningPage(fixture.token, browserHeaders());
    const download = () =>
      startDownload({ token: fixture.token, signedSessionId: null, headers: browserHeaders() });

    expect((await page())?.tracks[0].download).toBe("needs_feedback");
    expect(await download()).toEqual({ ok: false, reason: "unavailable" });

    await submitFeedback({
      token: fixture.token,
      feedback: feedbackInputSchema.parse({ rating: "4" }),
      signedSessionId: null,
      headers: browserHeaders(),
    });
    expect((await page())?.tracks[0].download).toBe("needs_feedback");

    await submitFeedback({
      token: fixture.token,
      feedback: feedbackInputSchema.parse({ rating: "4", comment: "Huge breakdown." }),
      signedSessionId: null,
      headers: browserHeaders(),
    });
    expect((await page())?.tracks[0].download).toBe("ready");
    expect(await download()).toMatchObject({ ok: true });
  });

  it("never asks for feedback when the campaign does not", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    expect((await loadListeningPage(fixture.token, browserHeaders()))?.tracks[0].download).toBe(
      "ready",
    );
  });

  it("keeps downloads off when the link does not allow them", async () => {
    const fixture = await createListenFixture({ feedbackBeforeDownload: true });
    expect((await loadListeningPage(fixture.token, browserHeaders()))?.tracks[0].download).toBe(
      "off",
    );
  });
});

describe("Will you play it?", () => {
  it("saves the one-tap answer and keeps it when the full form is sent", async () => {
    const fixture = await createListenFixture();
    const first = await submitWillPlay({
      token: fixture.token,
      willPlay: "yes",
      signedSessionId: null,
      headers: browserHeaders(),
    });
    expect(first).toEqual({ ok: true, created: true });

    await submitFeedback({
      token: fixture.token,
      feedback: feedbackInputSchema.parse({ rating: "5", comment: "In my set on Friday." }),
      signedSessionId: null,
      headers: browserHeaders(),
    });
    expect(await getFeedback(fixture.workspaceId, fixture.linkId)).toMatchObject({
      willPlay: "yes",
      rating: 5,
      comment: "In my set on Friday.",
    });

    // Changing the answer leaves the rest alone.
    await submitWillPlay({
      token: fixture.token,
      willPlay: "maybe",
      signedSessionId: null,
      headers: browserHeaders(),
    });
    const rows = await db()
      .select()
      .from(feedback)
      .where(eq(feedback.listenLinkId, fixture.linkId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ willPlay: "maybe", rating: 5 });
  });

  it("refuses the artist's own answer and closed links", async () => {
    const fixture = await createListenFixture();
    expect(
      await submitWillPlay({
        token: fixture.token,
        willPlay: "yes",
        signedSessionId: null,
        headers: await memberHeaders(fixture.workspaceId),
      }),
    ).toEqual({ ok: false, error: "preview" });
    const closed = await createListenFixture({ state: "revoked" });
    expect(
      await submitWillPlay({
        token: closed.token,
        willPlay: "yes",
        signedSessionId: null,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("play limits", () => {
  it("lets the last allowed play finish, then stops new ones", async () => {
    const fixture = await createListenFixture({ playLimit: 1 });
    const first = await loadListeningPage(fixture.token, browserHeaders());
    if (first?.tracks[0].player.kind !== "audio") throw new Error("expected the audio player");
    expect(first.tracks[0].player.src).toContain("?s=");

    const playing = visit(fixture);
    await playing.send(["page_view", "play_start"]);
    expect(
      (await db().select().from(listenLink).where(eq(listenLink.id, fixture.linkId)))[0],
    ).toMatchObject({ plays: 1 });

    // The visit that used the play keeps streaming (seeking asks for more bytes).
    const seek = fakeDropbox();
    const allowed = await streamAudio(
      { token: fixture.token, range: "bytes=100-", signedSessionId: playing.sid },
      seek,
    );
    expect(allowed.status).toBe(200);
    expect(seek).toHaveBeenCalledOnce();

    // A new visit gets no player and no audio.
    const later = await loadListeningPage(fixture.token, browserHeaders());
    expect(later?.tracks[0].player).toEqual({ kind: "used_up" });
    const fresh = fakeDropbox();
    const refused = await streamAudio(
      { token: fixture.token, range: null, signedSessionId: visit(fixture).sid },
      fresh,
    );
    expect(refused.status).toBe(404);
    const noSession = await streamAudio({ token: fixture.token, range: null }, fresh);
    expect(noSession.status).toBe(404);
    expect(fresh).not.toHaveBeenCalled();
  });

  it("does not use up a play on a listen of five seconds or less", async () => {
    const fixture = await createListenFixture({ playLimit: 1 });
    await visit(fixture).send(["page_view", "play_start"], 10, 5000);
    expect((await loadListeningPage(fixture.token, browserHeaders()))?.tracks[0].player.kind).toBe(
      "audio",
    );
  });

  it("never stops the artist", async () => {
    const fixture = await createListenFixture({ playLimit: 1 });
    await visit(fixture).send(["page_view", "play_start"]);
    const headers = await memberHeaders(fixture.workspaceId);
    expect((await loadListeningPage(fixture.token, headers))?.tracks[0].player.kind).toBe("audio");
    const fetchMock = fakeDropbox();
    const response = await streamAudio({ token: fixture.token, range: null, headers }, fetchMock);
    expect(response.status).toBe(200);
  });

  it("plays freely without a limit", async () => {
    const fixture = await createListenFixture();
    for (let index = 0; index < 3; index++) await visit(fixture).send(["page_view", "play_start"]);
    const page = await loadListeningPage(fixture.token, browserHeaders());
    if (page?.tracks[0].player.kind !== "audio") throw new Error("expected the audio player");
    expect(page.tracks[0].player.src).not.toContain("?s=");
  });
});

describe("downloads of uploaded files", () => {
  const audioFrames = Uint8Array.from([
    0xff,
    0xfb,
    0x90,
    0x64,
    ...Array.from({ length: 60 }, (_, i) => i),
  ]);

  async function withUpload(bytes: Uint8Array, fileName: string) {
    const fixture = await createListenFixture({ allowDownload: true, downloadUrl: null });
    const uploaded = await uploadTrackAudio(fixture.workspaceId, fixture.trackId, {
      fileName,
      body: bodyOf(bytes),
    });
    if (!uploaded.ok) throw new Error(uploaded.error);
    return fixture;
  }

  it("tags an MP3 with the track's details and names it after the track", async () => {
    const oldTag = Uint8Array.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 4, 1, 2, 3, 4]);
    const fixture = await withUpload(new Uint8Array([...oldTag, ...audioFrames]), "master.mp3");
    expect((await loadListeningPage(fixture.token, browserHeaders()))?.tracks[0].download).toBe(
      "ready",
    );

    const response = await downloadOf(fixture);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-disposition")).toContain(
      'filename="Nova Lights - Night Drive (Extended Mix).mp3"',
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Number(response.headers.get("content-length"))).toBe(bytes.byteLength);
    const tagSize = leadingId3Size(bytes);
    const tag = new TextDecoder().decode(bytes.subarray(0, tagSize));
    expect(tag).toContain("Night Drive");
    expect(tag).toContain("Nova Lights");
    expect(tag).toContain("124");
    expect(tag).toContain("8A");
    expect(tag).toContain("Unreleased promo");
    // The old tag is replaced, and the audio follows unchanged.
    expect(bytes.subarray(tagSize)).toEqual(audioFrames);
  });

  it("serves byte ranges of the tagged file, so downloads can resume", async () => {
    const fixture = await withUpload(audioFrames, "master.mp3");
    const whole = new Uint8Array(await (await downloadOf(fixture)).arrayBuffer());
    const part = await downloadOf(fixture, "bytes=10-29");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 10-29/${whole.byteLength}`);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(whole.subarray(10, 30));
    expect((await downloadOf(fixture, `bytes=${whole.byteLength + 5}-`)).status).toBe(416);
  });

  it("adds an id3 chunk to a WAV and fixes its size", async () => {
    const fmt = Buffer.alloc(24);
    fmt.write("fmt ", 0);
    fmt.writeUInt32LE(16, 4);
    const data = Buffer.alloc(8 + 32, 7);
    data.write("data", 0);
    data.writeUInt32LE(32, 4);
    const head = Buffer.alloc(12);
    head.write("RIFF", 0);
    head.writeUInt32LE(4 + fmt.length + data.length, 4);
    head.write("WAVE", 8);
    const fixture = await withUpload(Buffer.concat([head, fmt, data]), "master.wav");

    const bytes = new Uint8Array(await (await downloadOf(fixture)).arrayBuffer());
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(4, true)).toBe(bytes.byteLength - 8);
    const chunks = await readRiffChunks(bytes.byteLength, async (offset, length) =>
      bytes.subarray(offset, offset + length),
    );
    expect(chunks?.map((chunk) => chunk.id)).toEqual(["fmt ", "data", "id3 "]);
  });

  it("prefers a download link the artist added", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    await uploadTrackAudio(fixture.workspaceId, fixture.trackId, {
      fileName: "master.mp3",
      body: bodyOf(audioFrames),
    });
    const started = await startDownload({
      token: fixture.token,
      signedSessionId: null,
      headers: browserHeaders(),
    });
    if (!started.ok) throw new Error("expected a download");
    const location = new URL(started.location, "http://localhost:3000");
    const fetchMock = fakeDropbox();
    await streamDownloadFile(
      {
        token: fixture.token,
        expires: location.searchParams.get("expires"),
        signature: location.searchParams.get("signature"),
        range: null,
      },
      { fetchImpl: fetchMock, tool: null },
    );
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("streams the lighter copy of a WAV, but downloads give the original", async () => {
    const wav = Buffer.alloc(44 + 400, 7);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + 400, 4);
    wav.write("WAVE", 8);
    const fixture = await withUpload(wav, "master.wav");
    // Until then the track's Dropbox link plays.
    const before = await loadListeningPage(fixture.token, browserHeaders());
    if (before?.tracks[0].player.kind !== "audio") throw new Error("expected the audio player");
    expect(before.tracks[0].player.src).toBe(`/l/${fixture.token}/audio?link=1`);

    const copy = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(97, 1)]);
    const streamKey = newStorageKey(fixture.workspaceId, "mp3");
    await writeFile(uploadPath(streamKey), copy);
    const upload = await getTrackAudio(fixture.workspaceId, fixture.trackId);
    expect(
      await saveStreamCopy(fixture.workspaceId, upload!.id, {
        streamKey,
        streamSizeBytes: copy.length,
      }),
    ).toBe(true);

    const page = await loadListeningPage(fixture.token, browserHeaders());
    if (page?.tracks[0].player.kind !== "audio") throw new Error("expected the audio player");
    expect(page.tracks[0].player.src).toBe(`/l/${fixture.token}/audio?copy=1`);
    const streamed = await streamAudio({ token: fixture.token, range: null, copyWanted: true });
    expect(streamed.headers.get("content-type")).toBe("audio/mpeg");
    expect(Buffer.from(await streamed.arrayBuffer())).toEqual(copy);
    // A page from before the copy goes on with the link it opened on.
    const dropbox = fakeDropbox();
    await streamAudio({ token: fixture.token, range: "bytes=0-3", linkWanted: true }, dropbox);
    expect(dropbox).toHaveBeenCalledOnce();

    const download = await downloadOf(fixture);
    expect(download.headers.get("content-type")).toBe("audio/wav");
    const bytes = new Uint8Array(await download.arrayBuffer());
    expect(Buffer.from(bytes.subarray(0, 4)).toString()).toBe("RIFF");
    expect(bytes.byteLength).toBeGreaterThanOrEqual(wav.length);
  });

  it("gives nothing when the link does not allow downloads", async () => {
    const fixture = await createListenFixture({ downloadUrl: null });
    await uploadTrackAudio(fixture.workspaceId, fixture.trackId, {
      fileName: "master.mp3",
      body: bodyOf(audioFrames),
    });
    expect((await loadListeningPage(fixture.token, browserHeaders()))?.tracks[0].download).toBe(
      "off",
    );
    expect(
      await startDownload({
        token: fixture.token,
        signedSessionId: null,
        headers: browserHeaders(),
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe.each([
  ["master.wav", noiseWav(1)],
  ["master.flac", flacFrom(noiseWav(1))],
  ["master.aiff", aiffFrom(noiseWav(1))],
])("an uploaded %s on a listening page", (fileName, bytes) => {
  async function uploadPage(options: Parameters<typeof createListenFixture>[0] = { stream: null }) {
    const fixture = await createListenFixture({
      allowDownload: true,
      downloadUrl: null,
      ...options,
    });
    const result = await uploadTrackAudio(fixture.workspaceId, fixture.trackId, {
      fileName,
      body: bodyOf(bytes),
    });
    if (!result.ok) throw new Error(result.error);
    await saveCatalogSettings(fixture.workspaceId, {
      inEmails: true,
      audience: "everyone",
      lists: [],
      tiers: [],
      words: { heading: "More" },
      tracks: [{ trackId: fixture.trackId, download: "off" }],
    });
    const catalog = await catalogLinkForDelivery(fixture.workspaceId, fixture.contactId);
    const catalogToken = catalog?.url.split("/c/")[1] ?? "";
    const upload = await getTrackAudio(fixture.workspaceId, fixture.trackId);
    if (!upload) throw new Error("expected an upload");
    return {
      fixture,
      upload,
      players: async () => [
        (await loadListeningPage(fixture.token, browserHeaders()))?.tracks[0].player,
        (await loadCatalogPage(catalogToken, browserHeaders(), { deps: { tool: null } }))?.tracks[0]
          ?.player,
      ],
      // From both kinds of page, by an address that asks for nothing, the link or the copy.
      streams: (fetchImpl?: Fetch, now?: Date) =>
        Promise.all(
          [{}, { linkWanted: true }, { copyWanted: true }].flatMap((asked) => [
            streamAudio({ token: fixture.token, range: null, now, ...asked }, fetchImpl),
            streamCatalogAudio(
              { token: catalogToken, track: fixture.trackId, range: null, now, ...asked },
              fetchImpl,
            ),
          ]),
        ),
      storeCopy: async () => {
        const copy = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(97, 1)]);
        const streamKey = newStorageKey(fixture.workspaceId, "mp3");
        await writeFile(uploadPath(streamKey), copy);
        await saveStreamCopy(fixture.workspaceId, upload.id, {
          streamKey,
          streamSizeBytes: copy.length,
        });
        return copy;
      },
    };
  }

  it("is being prepared until its copy is there, and never streams itself", async () => {
    const { players, streams, storeCopy } = await uploadPage();
    for (const player of await players()) expect(player).toMatchObject({ kind: "preparing" });
    expect((await streams()).map((response) => response.status)).toEqual(Array(6).fill(404));

    const copy = await storeCopy();
    for (const player of await players()) {
      expect(player).toMatchObject({ kind: "audio", src: expect.stringContaining("copy=1") });
    }
    const answers = await streams();
    expect(answers.slice(0, 4).map((response) => response.status)).toEqual(Array(4).fill(404));
    const copies = answers.slice(4);
    expect(copies).toHaveLength(2);
    for (const response of copies) {
      expect(response.headers.get("content-type")).toBe("audio/mpeg");
      expect(Buffer.from(await response.arrayBuffer())).toEqual(copy);
    }
  });

  it("says nothing can be played when no copy could be made", async () => {
    const { fixture, upload, players, streams } = await uploadPage();
    await markStreamCopyFailed(fixture.workspaceId, upload.id, new Date());
    for (const player of await players()) expect(player).toEqual({ kind: "none" });
    expect((await streams()).map((response) => response.status)).toEqual(Array(6).fill(404));
  });

  it.each(["preparing", "failed"])(
    "plays the track's Dropbox link while the file is %s, until the copy is there",
    async (state) => {
      const { fixture, upload, players, streams, storeCopy } = await uploadPage({});
      if (state === "failed") {
        await markStreamCopyFailed(fixture.workspaceId, upload.id, new Date());
      }
      const opened = await players();
      for (const player of opened) {
        expect(player).toMatchObject({ kind: "audio", peaks: null, durationMs: null });
        expect(player).toMatchObject({ src: expect.stringMatching(/[?&]link=1$/) });
      }
      // The copy, or nothing in the address: that page did not open on the link.
      const early = await streams(fakeDropbox());
      expect(early.map((response) => response.status)).toEqual([404, 404, 200, 200, 404, 404]);
      for (const response of early.slice(2, 4)) {
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(FROM_DROPBOX);
      }

      // Uploaded long ago: the day counts from the copy, which may come late.
      await db()
        .update(trackAudio)
        .set({ createdAt: new Date(Date.now() - 48 * 3_600_000) })
        .where(eq(trackAudio.id, upload.id));
      const copy = await storeCopy();
      for (const player of await players()) {
        expect(player).toMatchObject({ kind: "audio", src: expect.stringContaining("copy=1") });
      }
      // A page that opened on the link goes on with it: a piece of another file would break it.
      const [, , page, catalog, pageCopy, catalogCopy] = await streams(fakeDropbox());
      for (const response of [page!, catalog!]) {
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(FROM_DROPBOX);
      }
      expect(Buffer.from(await pageCopy!.arrayBuffer())).toEqual(copy);
      expect(Buffer.from(await catalogCopy!.arrayBuffer())).toEqual(copy);

      // Nobody still has such a page open two days later.
      const later = new Date(Date.now() + 48 * 3_600_000);
      const [, , late, lateCatalog] = await streams(fakeDropbox(), later);
      expect([late!.status, lateCatalog!.status]).toEqual([404, 404]);
    },
  );

  it("plays the track's SoundCloud link meanwhile, and still never the file itself", async () => {
    const { fixture, upload, players, streams, storeCopy } = await uploadPage({
      stream: {
        kind: "soundcloud_secret",
        url: SOUNDCLOUD_SECRET_URL,
        soundcloudTrackId: "123456789",
      },
    });
    for (const player of await players()) expect(player).toMatchObject({ kind: "soundcloud" });
    await markStreamCopyFailed(fixture.workspaceId, upload.id, new Date());
    for (const player of await players()) expect(player).toMatchObject({ kind: "soundcloud" });
    expect((await streams()).map((response) => response.status)).toEqual(Array(6).fill(404));
    await storeCopy();
    for (const player of await players()) expect(player).toMatchObject({ kind: "audio" });
  });

  it("says it is being prepared when the link cannot play either", async () => {
    const { players } = await uploadPage({
      stream: { kind: "soundcloud_public", url: "not a secret link", soundcloudTrackId: "" },
    });
    for (const player of await players()) expect(player).toMatchObject({ kind: "preparing" });
  });

  it("keeps the rules of the listening link", async () => {
    const { fixture, players, streams } = await uploadPage({ playLimit: 1 });
    await db().update(listenLink).set({ plays: 1 }).where(eq(listenLink.id, fixture.linkId));
    expect((await players())[0]).toEqual({ kind: "used_up" });
    // Every second answer is the catalog's, which knows no play limit.
    const used = (await streams(fakeDropbox())).filter((_, index) => index % 2 === 0);
    expect(used.map((response) => response.status)).toEqual([404, 404, 404]);
    await db()
      .update(listenLink)
      .set({ plays: 0, revokedAt: new Date() })
      .where(eq(listenLink.id, fixture.linkId));
    expect(await loadListeningPage(fixture.token, browserHeaders())).toBeNull();
    const refused = fakeDropbox();
    for (const linkWanted of [false, true]) {
      const response = await streamAudio(
        { token: fixture.token, range: null, linkWanted },
        refused,
      );
      expect(response.status).toBe(404);
    }
    expect(refused).not.toHaveBeenCalled();
  });
});

/** One MPEG frame header is all that tells an MP3 from the rest. */
const MP3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(400, 3)]);

it("streams an uploaded MP3 as it is, whatever the address says", async () => {
  const fixture = await createListenFixture({ downloadUrl: null });
  await uploadTrackAudio(fixture.workspaceId, fixture.trackId, {
    fileName: "master.mp3",
    body: bodyOf(MP3),
  });
  const page = await loadListeningPage(fixture.token, browserHeaders());
  expect(page?.tracks[0].player.kind).toBe("audio");
  for (const copyWanted of [false, true]) {
    const response = await streamAudio({ token: fixture.token, range: null, copyWanted });
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect((await response.arrayBuffer()).byteLength).toBe(MP3.length);
  }
});

describe("per-recipient access", () => {
  async function campaignWithRecipient(settings: {
    allowDownload: boolean;
    playLimit: number | null;
  }) {
    const workspaceId = await createWorkspace();
    const [owner] = await db()
      .insert(user)
      .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
      .returning({ id: user.id });
    const fixture = await createListenFixture({ workspaceId });
    const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
    const created = await createCampaign(
      workspaceId,
      {
        name: "Night Drive promo two",
        trackId: fixture.trackId,
        channelAccountId: accountId,
        linkExpiryDays: 30,
        ...settings,
      },
      owner!.id,
    );
    if (!created.ok) throw new Error(created.field);
    const email = `rowan-${randomUUID()}@example.com`;
    const [contactRow] = await db()
      .insert(contact)
      .values({ workspaceId, name: "Rowan Vale", email, emailNormalized: email })
      .returning({ id: contact.id });
    await addRecipients(workspaceId, created.id, [contactRow!.id], owner!.id);
    const [recipient] = await listCampaignRecipients(workspaceId, created.id);
    if (!recipient) throw new Error("no recipient");
    return { workspaceId, recipient };
  }

  it("creates each recipient's link with the campaign's settings", async () => {
    const { recipient } = await campaignWithRecipient({ allowDownload: true, playLimit: 3 });
    expect(recipient.access).toEqual({ allowDownload: true, playLimit: 3, plays: 0 });
  });

  it("changes one recipient's link, only inside the workspace", async () => {
    const { workspaceId, recipient } = await campaignWithRecipient({
      allowDownload: false,
      playLimit: null,
    });
    const other = await createWorkspace();
    expect(
      await updateRecipientAccess(other, recipient.recipientId, {
        allowDownload: true,
        playLimit: 1,
      }),
    ).toBe(false);
    expect(
      await updateRecipientAccess(workspaceId, recipient.recipientId, {
        allowDownload: true,
        playLimit: 2,
      }),
    ).toBe(true);
    const [row] = await db()
      .select({ allowDownload: listenLink.allowDownload, playLimit: listenLink.playLimit })
      .from(listenLink)
      .where(eq(listenLink.campaignRecipientId, recipient.recipientId));
    expect(row).toEqual({ allowDownload: true, playLimit: 2 });
  });
});
