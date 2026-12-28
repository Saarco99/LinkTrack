import { randomUUID } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  browserHeaders,
  createListenFixture,
  createReleaseFixture,
  DROPBOX_DOWNLOAD_URL,
  memberHeaders,
  type ListenFixture,
  type ReleaseFixture,
} from "@tests/integration/listening-fixtures";
import { aiffFrom, flacFrom } from "@tests/marks/generated-formats";
import { noiseWav } from "@tests/marks/generated-sound";
import { createFakeMarkingTool, quietWav, type FakeMarkingTool } from "@tests/support/fake-marking";
import { createFakePacker } from "@tests/support/fake-packer";
import { signDownload, signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  downloadMark,
  listenLink,
  listenLinkTrack,
  markPlan,
  releaseTrack,
  trackAudio,
} from "@/server/db/schema";
import { audioLimits } from "@/server/domain/audio";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import {
  acceptBeacon,
  loadListeningPage,
  loadPrivacyNotice,
  startDownload,
  submitFeedback,
} from "./listening";
import { streamDownloadFile, type Fetch } from "./listening-media";
import { campaignDownloadIsUnmarkable, type MarkingDeps } from "./marked-downloads";
import { packUploads } from "./pack-uploads";
import { uploadTrackAudio } from "./track-audio";

const uploads = process.env.UPLOADS_DIR ?? "";
const copiesDir = path.join(uploads, ".marked");

let tool: FakeMarkingTool;
beforeEach(() => {
  tool = createFakeMarkingTool();
});
afterAll(() => rm(uploads, { recursive: true, force: true }));

async function uploaded(name: string, bytes: Buffer): Promise<ListenFixture> {
  const fixture = await createListenFixture({ allowDownload: true, downloadUrl: null });
  const result = await uploadTrackAudio(fixture.workspaceId, fixture.trackId, {
    fileName: name,
    body: new Blob([new Uint8Array(bytes)]).stream(),
  });
  if (!result.ok) throw new Error(result.error);
  return fixture;
}

async function visit(fixture: ListenFixture): Promise<string> {
  const now = new Date();
  const sid = signListenSession(fixture.linkId, now);
  await acceptBeacon({
    token: fixture.token,
    body: { sid, visible: true, events: ["page_view"], listenedMs: 0 },
    headers: browserHeaders(),
    now,
  });
  return sid;
}

const noFetch = vi.fn<Fetch>(() => Promise.reject(new Error("nothing to fetch")));

const start = async (
  fixture: ListenFixture,
  headers = browserHeaders(),
  fetchImpl: Fetch = noFetch,
) =>
  startDownload(
    { token: fixture.token, signedSessionId: await visit(fixture), headers },
    { tool, fetchImpl },
  );

function file(fixture: ListenFixture, range: string | null = null, fetchImpl: Fetch = noFetch) {
  const grant = signDownload({ linkId: fixture.linkId });
  return streamDownloadFile(
    {
      token: fixture.token,
      expires: String(grant.expires),
      signature: grant.signature,
      range,
    },
    { tool, fetchImpl },
  );
}

const bytesOf = async (response: Response) => Buffer.from(await response.arrayBuffer());

const markOf = async (fixture: ListenFixture) => {
  const [row] = await db()
    .select()
    .from(downloadMark)
    .where(eq(downloadMark.listenLinkId, fixture.linkId));
  return row;
};

const downloadsOf = async (fixture: ListenFixture) => {
  const [row] = await db()
    .select({ downloads: listenLink.downloads })
    .from(listenLink)
    .where(eq(listenLink.id, fixture.linkId));
  return row?.downloads;
};

/** Files the marking work left behind, finished copies not counted. */
async function leftovers(): Promise<string[]> {
  return readdir(path.join(copiesDir, "work")).catch(() => []);
}

describe("downloads of an uploaded file", () => {
  it("carry the recipient's own mark, tagged and named like before", async () => {
    const fixture = await uploaded("night.wav", quietWav());
    const started = await start(fixture);
    expect(started).toMatchObject({ ok: true, counted: true });

    const response = await file(fixture);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    expect(response.headers.get("content-disposition")).toContain(
      'filename="Nova Lights - Night Drive (Extended Mix).wav"',
    );
    const mark = await markOf(fixture);
    const bytes = await bytesOf(response);
    expect(bytes.includes(mark!.mark)).toBe(true);
    expect(bytes.includes("id3 ")).toBe(true);
    expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
    expect(mark!.firstDownloadedAt).not.toBeNull();
    expect(mark!.lastDownloadedAt).not.toBeNull();
    expect(await leftovers()).toEqual([]);
  });

  it("give every link its own mark", async () => {
    const first = await uploaded("night.wav", quietWav());
    const second = await uploaded("night.wav", quietWav());
    await start(first);
    await start(second);
    expect((await markOf(first))!.mark).not.toBe((await markOf(second))!.mark);
    expect((await bytesOf(await file(second))).includes((await markOf(first))!.mark)).toBe(false);
  });

  it("resume with the same bytes from one marking run", async () => {
    const fixture = await uploaded("night.wav", quietWav());
    await start(fixture);
    const whole = await bytesOf(await file(fixture));
    const part = await file(fixture, "bytes=50-499");
    expect(part.status).toBe(206);
    expect(await bytesOf(part)).toEqual(whole.subarray(50, 500));
    const rest = await bytesOf(await file(fixture, "bytes=500-"));
    expect(rest).toEqual(whole.subarray(500));
    expect(tool.added).toHaveLength(1);
  });

  it("make one run for requests that arrive together", async () => {
    tool = createFakeMarkingTool({ delayMs: 50 });
    const fixture = await uploaded("night.wav", quietWav());
    const answers = await Promise.all([file(fixture), file(fixture), file(fixture)]);
    const bodies = await Promise.all(answers.map(bytesOf));
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
    expect(tool.added).toHaveLength(1);
  });

  it("run the marking again after the artist replaced the file, with the same mark", async () => {
    const fixture = await uploaded("night.wav", quietWav());
    const before = await bytesOf(await file(fixture));
    await uploadTrackAudio(fixture.workspaceId, fixture.trackId, {
      fileName: "v2.wav",
      body: new Blob([new Uint8Array(quietWav(2))]).stream(),
    });
    const after = await bytesOf(await file(fixture));
    expect(after.length).toBeGreaterThan(before.length);
    expect(tool.added.map((run) => run.mark)).toEqual([
      (await markOf(fixture))!.mark,
      (await markOf(fixture))!.mark,
    ]);
  });

  it("keep an MP3 an MP3", async () => {
    const mp3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(2000)]);
    const fixture = await uploaded("night.mp3", mp3);
    const response = await file(fixture);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-disposition")).toContain(".mp3");
    expect(tool.added[0]!.format).toBe("mp3");
    expect((await bytesOf(response)).subarray(0, 3).toString()).toBe("ID3");
  });
});

describe("downloads of a whole track", () => {
  const HEADER = 44;
  const FRAME_BYTES = 4;
  const master = noiseWav(60, { sampleRate: 8000 });

  it("change a few short windows, and not a sample in between", async () => {
    const fixture = await uploaded("night.wav", master);
    const copy = await bytesOf(await file(fixture));
    let changed = 0;
    for (let at = HEADER; at < master.length; at += FRAME_BYTES) {
      if (master.readInt32LE(at) !== copy.readInt32LE(at)) changed += 1;
    }
    expect(changed).toBeGreaterThan(0);
    expect(changed / (master.length / FRAME_BYTES)).toBeLessThan(0.14);
    expect(copy.includes((await markOf(fixture))!.shortMark!)).toBe(true);
    expect(tool.added).toEqual([]);
    expect(await leftovers()).toEqual([]);
  });

  it("remember the windows, so the next person's copy has them in the same places", async () => {
    const fixture = await uploaded("night.wav", master);
    await file(fixture);
    const [plan] = await db().select().from(markPlan).where(eq(markPlan.trackId, fixture.trackId));
    expect(plan).toMatchObject({ workspaceId: fixture.workspaceId, seconds: 60 });
    const second = await createListenFixture({
      workspaceId: fixture.workspaceId,
      reuse: { trackId: fixture.trackId, campaignId: fixture.campaignId },
      allowDownload: true,
    });
    await file(second);
    expect(tool.addedShort).toHaveLength(2);
    expect(new Set(tool.addedShort).size).toBe(2);
    const plans = await db().select().from(markPlan).where(eq(markPlan.trackId, fixture.trackId));
    expect(plans).toEqual([plan]);
  });

  it("are marked from start to end when short marks cannot be read back", async () => {
    tool.weakClips = 100;
    const fixture = await uploaded("night.wav", master);
    const copy = await bytesOf(await file(fixture));
    expect(tool.added).toEqual([{ format: "wav", mark: (await markOf(fixture))!.mark }]);
    expect(copy.includes((await markOf(fixture))!.mark)).toBe(true);
  });
});

describe.each([
  ["flac", "audio/flac", flacFrom],
  ["aiff", "audio/aiff", aiffFrom],
] as const)("downloads of an uploaded %s", (format, contentType, packed) => {
  const master = noiseWav(60, { sampleRate: 8000 });
  const page = async (fixture: ListenFixture, using: FakeMarkingTool | null) => {
    const loaded = await loadListeningPage(fixture.token, browserHeaders(), new Date(), {
      tool: using,
    });
    return loaded?.tracks[0];
  };

  it("are a marked WAV of the same sound, and the page says so", async () => {
    tool.heard = master;
    const fixture = await uploaded(`night.${format}`, packed(master));
    expect(await page(fixture, tool)).toMatchObject({
      download: "ready",
      downloadIsMarked: true,
      downloadFormat: "wav",
    });
    const response = await file(fixture);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    expect(response.headers.get("content-disposition")).toContain(".wav");
    const copy = await bytesOf(response);
    expect(copy.subarray(0, 4).toString()).toBe("RIFF");
    expect(copy.includes((await markOf(fixture))!.shortMark!)).toBe(true);
    let changed = 0;
    for (let at = 44; at < master.length; at += 4) {
      if (master.readInt32LE(at) !== copy.readInt32LE(at)) changed += 1;
    }
    expect(changed / (master.length / 4)).toBeLessThan(0.14);
    expect(await leftovers()).toEqual([]);
  });

  it("go out as they were uploaded where nothing is marked", async () => {
    const bytes = packed(master);
    const fixture = await uploaded(`night.${format}`, bytes);
    expect(await page(fixture, null)).toMatchObject({
      downloadIsMarked: false,
      downloadFormat: format,
    });
    const grant = signDownload({ linkId: fixture.linkId });
    const response = await streamDownloadFile(
      {
        token: fixture.token,
        expires: String(grant.expires),
        signature: grant.signature,
        range: null,
      },
      { tool: null, fetchImpl: noFetch },
    );
    expect(response.headers.get("content-type")).toBe(contentType);
    expect(response.headers.get("content-disposition")).toContain(`.${format}`);
    expect((await bytesOf(response)).equals(bytes)).toBe(true);
  });

  it("are not sent at all when marking fails", async () => {
    const fixture = await uploaded(`night.${format}`, packed(master));
    tool.broken = true;
    expect((await file(fixture)).status).toBe(503);
    expect(await leftovers()).toEqual([]);
  });
});

describe("downloads of a release", () => {
  async function uploadedRelease(feedbackBeforeDownload = false): Promise<ReleaseFixture> {
    const fixture = await createReleaseFixture({
      titles: ["Night Drive", "Slow Tide"],
      allowDownload: true,
      downloadUrl: null,
      feedbackBeforeDownload,
    });
    for (const trackId of fixture.trackIds) {
      const result = await uploadTrackAudio(fixture.workspaceId, trackId, {
        fileName: "master.wav",
        body: new Blob([new Uint8Array(quietWav())]).stream(),
      });
      if (!result.ok) throw new Error(result.error);
    }
    return fixture;
  }

  const startTrack = async (fixture: ReleaseFixture, track?: string) =>
    startDownload(
      {
        token: fixture.token,
        signedSessionId: await visit(fixture),
        headers: browserHeaders(),
        ...(track === undefined ? {} : { track }),
      },
      { tool, fetchImpl: noFetch },
    );

  /** Follows the address the button's answer leads to. */
  const follow = (token: string, location: string, track?: string) => {
    const query = new URL(location, "http://localhost").searchParams;
    return streamDownloadFile(
      {
        token,
        track: track ?? query.get("track"),
        expires: query.get("expires"),
        signature: query.get("signature"),
        range: null,
      },
      { tool, fetchImpl: noFetch },
    );
  };

  it("are one marked file per track, counted per track", async () => {
    const fixture = await uploadedRelease();
    const [first = "", second = ""] = fixture.trackIds;
    const started = [await startTrack(fixture, first), await startTrack(fixture, second)];
    const files = await Promise.all(
      started.map(async (result) => {
        if (!result.ok) throw new Error(result.reason);
        expect(result.counted).toBe(true);
        const response = await follow(fixture.token, result.location);
        expect(response.status).toBe(200);
        return bytesOf(response);
      }),
    );
    const marks = await db()
      .select()
      .from(downloadMark)
      .where(eq(downloadMark.listenLinkId, fixture.linkId));
    expect(marks).toHaveLength(2);
    expect(new Set(marks.map((mark) => mark.mark)).size).toBe(2);
    for (const [index, trackId] of fixture.trackIds.entries()) {
      const mark = marks.find((row) => row.trackId === trackId)?.mark ?? "missing";
      const bytes = files[index] ?? Buffer.alloc(0);
      expect(bytes.includes(mark)).toBe(true);
    }
    expect(await downloadsOf(fixture)).toBe(2);
    const perTrack = await db()
      .select({ trackId: listenLinkTrack.trackId, downloads: listenLinkTrack.downloads })
      .from(listenLinkTrack)
      .where(eq(listenLinkTrack.listenLinkId, fixture.linkId));
    expect(new Map(perTrack.map((row) => [row.trackId, row.downloads]))).toEqual(
      new Map([
        [first, 1],
        [second, 1],
      ]),
    );
  });

  it("refuse a track that is not on the release, and a grant of another track", async () => {
    const fixture = await uploadedRelease();
    const [first = "", second = ""] = fixture.trackIds;
    const other = await uploaded("other.wav", quietWav());
    for (const track of [other.trackId, "not-an-id", "", undefined]) {
      expect(await startTrack(fixture, track)).toEqual({ ok: false, reason: "unavailable" });
    }
    const started = await startTrack(fixture, first);
    if (!started.ok) throw new Error(started.reason);
    expect((await follow(fixture.token, started.location, second)).status).toBe(404);
    expect(await downloadsOf(fixture)).toBe(1);
  });

  it("stop when the track leaves the release", async () => {
    const fixture = await uploadedRelease();
    const [first = ""] = fixture.trackIds;
    const started = await startTrack(fixture, first);
    if (!started.ok) throw new Error(started.reason);
    await db().delete(releaseTrack).where(eq(releaseTrack.trackId, first));
    expect((await follow(fixture.token, started.location)).status).toBe(404);
  });

  it("all unlock with one feedback when the campaign asks for it first", async () => {
    const fixture = await uploadedRelease(true);
    const states = async () =>
      (await loadListeningPage(fixture.token, browserHeaders(), new Date(), { tool }))?.tracks.map(
        (track) => track.download,
      );
    expect(await states()).toEqual(["needs_feedback", "needs_feedback"]);
    expect((await startTrack(fixture, fixture.trackIds[0])).ok).toBe(false);
    await submitFeedback({
      token: fixture.token,
      feedback: feedbackInputSchema.parse({ rating: "5", comment: "Strong from start to end." }),
      signedSessionId: null,
      headers: browserHeaders(),
    });
    expect(await states()).toEqual(["ready", "ready"]);
    expect((await startTrack(fixture, fixture.trackIds[1])).ok).toBe(true);
  });
});

describe("when marking fails", () => {
  it("sends no file, counts no download and says to try again", async () => {
    const fixture = await uploaded("night.wav", quietWav());
    tool.broken = true;
    expect(await start(fixture)).toEqual({ ok: false, reason: "not_prepared" });
    expect(await downloadsOf(fixture)).toBe(0);
    expect((await markOf(fixture))!.firstDownloadedAt).toBeNull();

    const response = await file(fixture);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("60");
    expect((await bytesOf(response)).includes("RIFF")).toBe(false);
    expect(await leftovers()).toEqual([]);

    // The next try works, so one bad moment never blocks a person for good.
    tool.broken = false;
    expect(await start(fixture)).toMatchObject({ ok: true, counted: true });
    expect(await downloadsOf(fixture)).toBe(1);
  });
});

describe("the artist on a recipient's page", () => {
  it("gets that person's marked copy without a first download being recorded", async () => {
    const fixture = await uploaded("night.wav", quietWav());
    const headers = await memberHeaders(fixture.workspaceId);
    expect(await start(fixture, headers)).toMatchObject({ ok: true, counted: false });
    const mark = await markOf(fixture);
    expect((await bytesOf(await file(fixture))).includes(mark!.mark)).toBe(true);
    expect(mark!.firstDownloadedAt).toBeNull();
  });
});

/** Dropbox answering with a whole file. */
function dropbox(bytes: Buffer, type = "application/binary") {
  return vi.fn<Fetch>(async () => {
    const response = new Response(new Uint8Array(bytes), { headers: { "content-type": type } });
    Object.defineProperty(response, "url", { value: "https://uc1.dl.dropboxusercontent.com/x" });
    return response;
  });
}

describe("downloads from a Dropbox link", () => {
  const fixtureFor = (name: string) =>
    createListenFixture({
      allowDownload: true,
      downloadUrl: `https://www.dropbox.com/scl/fi/${randomUUID()}/${name}?rlkey=secret-rlkey&raw=1`,
    });

  it("are fetched once and marked, under the file's own name", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    const fetchImpl = dropbox(quietWav());
    expect(await start(fixture, browserHeaders(), fetchImpl)).toMatchObject({ ok: true });
    const response = await file(fixture, null, fetchImpl);
    expect(response.headers.get("content-disposition")).toContain("Night Drive (Extended).wav");
    expect((await bytesOf(response)).includes((await markOf(fixture))!.mark)).toBe(true);
    expect(await (await file(fixture, "bytes=0-3", fetchImpl)).text()).toBe("RIFF");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(DROPBOX_DOWNLOAD_URL);
    expect(await leftovers()).toEqual([]);
  });

  it("leave as WAV when the linked file is another lossless format", async () => {
    const fixture = await fixtureFor("master.flac");
    const response = await file(fixture, null, dropbox(quietWav()));
    expect(response.headers.get("content-disposition")).toContain("master.wav");
    expect(tool.added[0]!.format).toBe("wav");
  });

  it("send an archive as it is, without a mark", async () => {
    const fixture = await fixtureFor("stems.zip");
    const zip = Buffer.from("PK archive");
    const fetchImpl = dropbox(zip);
    expect(await start(fixture, browserHeaders(), fetchImpl)).toMatchObject({ ok: true });
    expect(await bytesOf(await file(fixture, null, fetchImpl))).toEqual(zip);
    expect(tool.added).toEqual([]);
    expect(await markOf(fixture)).toBeUndefined();
  });

  it("fail when Dropbox does not give the file, rather than going out unmarked", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    const deadLink = dropbox(Buffer.from("<html>"), "text/html");
    expect(await start(fixture, browserHeaders(), deadLink)).toEqual({
      ok: false,
      reason: "not_prepared",
    });
    expect((await file(fixture, null, deadLink)).status).toBe(503);
    expect(tool.added).toEqual([]);
    expect(await leftovers()).toEqual([]);
  });
});

describe.each([
  ["WAV", quietWav()],
  ["AIFF", aiffFrom(quietWav())],
])("downloads of a %s that is kept as FLAC", (_, master) => {
  /** Packs the upload as the worker does, and removes it. */
  async function packedAway(fixture: ListenFixture) {
    const peaks = Array.from({ length: audioLimits.peaks }, () => 0.5);
    const ready = { streamKey: `${randomUUID()}.mp3`, streamSizeBytes: 1, peaks };
    await db().update(trackAudio).set(ready);
    const packer = createFakePacker();
    const hours = (count: number) => () => new Date(Date.now() + count * 60 * 60 * 1000);
    const deps = { packer, freeBytes: async () => 1024 ** 4 };
    expect(await packUploads({ ...deps, now: hours(25) })).toMatchObject({ packed: 1 });
    expect(await packUploads({ ...deps, now: hours(50) })).toMatchObject({ removed: 1 });
    const folder = await readdir(path.join(uploads, fixture.workspaceId));
    expect(folder.map((name) => path.extname(name))).toEqual([".flac"]);
    return packer;
  }

  const download = async (
    fixture: ListenFixture,
    deps: MarkingDeps,
    range: string | null = null,
  ) => {
    const grant = signDownload({ linkId: fixture.linkId });
    const { expires, signature } = grant;
    return streamDownloadFile(
      { token: fixture.token, expires: String(expires), signature, range },
      deps,
    );
  };

  beforeEach(() => db().delete(trackAudio));

  it("are the same marked file as before, unpacked once for everyone", async () => {
    const fixture = await uploaded("night.wav", master);
    const before = await bytesOf(await download(fixture, { tool }));
    await rm(copiesDir, { recursive: true, force: true });
    const packer = await packedAway(fixture);
    packer.unpacked.length = 0;

    expect(await bytesOf(await download(fixture, { tool, packer }))).toEqual(before);
    expect(await bytesOf(await download(fixture, { tool, packer }))).toEqual(before);
    expect(packer.unpacked).toHaveLength(1);
  });

  it("are the upload itself, byte for byte and in ranges, where nothing is marked", async () => {
    const fixture = await uploaded("night.wav", master);
    const before = await bytesOf(await download(fixture, { tool: null }));
    const packer = await packedAway(fixture);
    packer.unpacked.length = 0;
    const deps = { tool: null, packer };
    expect(await bytesOf(await download(fixture, deps))).toEqual(before);
    const part = await download(fixture, deps, "bytes=100-199");
    expect(part.status).toBe(206);
    expect(await bytesOf(part)).toEqual(before.subarray(100, 200));
    expect(packer.unpacked).toHaveLength(1);
  });

  it("are not sent when the file cannot be unpacked, and leave nothing behind", async () => {
    const fixture = await uploaded("night.wav", master);
    const packer = await packedAway(fixture);
    const broken = { ...packer, unpack: () => Promise.reject(new Error("broken")) };
    for (const deps of [
      { tool, packer: broken },
      { tool: null, packer: broken },
      { tool, packer: null },
    ]) {
      expect((await download(fixture, deps)).status).toBe(503);
    }
    expect(await readdir(path.join(copiesDir, "work"))).toEqual([]);
  });
});

describe("a server without the marking programs", () => {
  it("sends the upload as before and makes no mark", async () => {
    const fixture = await uploaded("night.wav", quietWav());
    const grant = signDownload({ linkId: fixture.linkId });
    expect(
      await startDownload(
        { token: fixture.token, signedSessionId: await visit(fixture), headers: browserHeaders() },
        { tool: null },
      ),
    ).toMatchObject({ ok: true, counted: true });
    const response = await streamDownloadFile(
      {
        token: fixture.token,
        expires: String(grant.expires),
        signature: grant.signature,
        range: null,
      },
      { tool: null },
    );
    expect((await bytesOf(response)).subarray(12, 60)).toEqual(quietWav().subarray(12, 60));
    expect(await markOf(fixture)).toBeUndefined();
  });

  it("sends each track of a release as uploaded, counted per track, with no mark", async () => {
    const fixture = await createReleaseFixture({
      titles: ["Night Drive", "Slow Tide"],
      allowDownload: true,
      downloadUrl: null,
    });
    const [, second = ""] = fixture.trackIds;
    for (const trackId of fixture.trackIds) {
      const result = await uploadTrackAudio(fixture.workspaceId, trackId, {
        fileName: "master.wav",
        body: new Blob([new Uint8Array(quietWav())]).stream(),
      });
      if (!result.ok) throw new Error(result.error);
    }
    const started = await startDownload(
      {
        token: fixture.token,
        track: second,
        signedSessionId: await visit(fixture),
        headers: browserHeaders(),
      },
      { tool: null },
    );
    if (!started.ok) throw new Error(started.reason);
    expect(started.counted).toBe(true);
    const query = new URL(started.location, "http://localhost").searchParams;
    const response = await streamDownloadFile(
      {
        token: fixture.token,
        track: query.get("track"),
        expires: query.get("expires"),
        signature: query.get("signature"),
        range: null,
      },
      { tool: null },
    );
    expect((await bytesOf(response)).subarray(12, 60)).toEqual(quietWav().subarray(12, 60));
    expect(
      await db().select().from(downloadMark).where(eq(downloadMark.listenLinkId, fixture.linkId)),
    ).toEqual([]);
    const perTrack = await db()
      .select({ trackId: listenLinkTrack.trackId, downloads: listenLinkTrack.downloads })
      .from(listenLinkTrack)
      .where(eq(listenLinkTrack.listenLinkId, fixture.linkId));
    expect(perTrack).toEqual([{ trackId: second, downloads: 1 }]);
  });
});

describe("what the listening page tells", () => {
  const marked = async (fixture: ListenFixture, using: FakeMarkingTool | null) =>
    (await loadListeningPage(fixture.token, browserHeaders(), new Date(), { tool: using }))
      ?.tracks[0].downloadIsMarked;

  it("claims a mark only when the download will carry one", async () => {
    const wav = await uploaded("night.wav", quietWav());
    expect(await marked(wav, tool)).toBe(true);
    expect(await marked(wav, null)).toBe(false);

    const zip = await createListenFixture({
      allowDownload: true,
      downloadUrl: "https://www.dropbox.com/scl/fi/x/stems.zip?rlkey=secret&raw=1",
    });
    expect(await marked(zip, tool)).toBe(false);

    const noDownload = await createListenFixture();
    expect(await marked(noDownload, tool)).toBe(false);
  });
});

it("the privacy notice speaks of marks only where they are made", async () => {
  const { token } = await createListenFixture();
  const tells = async (using: FakeMarkingTool | null) =>
    (await loadPrivacyNotice(token, new Date(), { tool: using }))?.tellsAboutMarks;
  expect(await tells(tool)).toBe(true);
  expect(await tells(null)).toBe(false);
});

describe("the artist's warning about a file that cannot be marked", () => {
  const warned = async (
    options: { name: string; linkAllows: boolean; campaignAllows: boolean },
    using: FakeMarkingTool | null = tool,
  ) => {
    const fixture = await createListenFixture({
      allowDownload: options.linkAllows,
      downloadUrl: `https://www.dropbox.com/scl/fi/x/${options.name}?rlkey=secret&raw=1`,
    });
    const campaign = {
      id: fixture.campaignId,
      trackId: fixture.trackId,
      releaseId: null,
      allowDownload: options.campaignAllows,
    };
    return campaignDownloadIsUnmarkable(fixture.workspaceId, campaign, { tool: using });
  };

  it("shows when someone can download the file", async () => {
    const zip = { name: "stems.zip", linkAllows: false, campaignAllows: true };
    expect(await warned(zip)).toBe(true);
    expect(await warned({ ...zip, linkAllows: true, campaignAllows: false })).toBe(true);
    expect(await warned({ ...zip, campaignAllows: false })).toBe(false);
    expect(await warned({ ...zip, name: "night.wav" })).toBe(false);
    expect(await warned(zip, null)).toBe(false);
  });
});
