import { mkdir, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { aiffFrom, flacFrom } from "@tests/marks/generated-formats";
import { noiseWav } from "@tests/marks/generated-sound";
import { createTrack, createWorkspace } from "../../../tests/integration/fixtures";
import { ProgramError } from "@/server/audio/programs";
import type { StreamEncoder } from "@/server/audio/stream-encoder";
import { db } from "@/server/db/client";
import { trackAudio } from "@/server/db/schema";
import {
  clearStreamCopyFailures,
  getTrackAudio,
  listTrackAudio,
  saveWaveform,
} from "@/server/repositories/track-audio";
import { audioLimits, type Waveform } from "@/server/domain/audio";
import { playbackOf } from "@/server/domain/stream-copy";
import { workspaceUploadBytes } from "@/server/repositories/storage-usage";
import { makeStreamCopies, removeLeftoverEncodings } from "./stream-copies";
import { removeTrackAudio, streamResponse, uploadTrackAudio } from "./track-audio";

const uploadsDir = process.env.UPLOADS_DIR ?? "";

function bodyOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function wavBytes(dataBytes = 400): Uint8Array {
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write("WAVE", 8);
  for (let index = 44; index < wav.length; index += 1) wav[index] = index % 251;
  return wav;
}

const mp3Bytes = () => Buffer.concat([Buffer.from("ID3"), Buffer.alloc(200, 7)]);

const ALL = ["wav", "flac", "aiff"] as const;

/** Stands in for LAME: a "copy" a quarter of the size, made of the input's bytes. */
function fakeEncoder(seen: string[] = []): StreamEncoder {
  return {
    formats: ALL,
    encode: async ({ input, output }) => {
      seen.push(input);
      const sound = await readFile(input);
      await writeFile(
        output,
        Buffer.concat([Buffer.from("ID3"), sound.subarray(0, sound.length / 4)]),
      );
      return null;
    },
  };
}

const failingEncoder: StreamEncoder = {
  formats: ALL,
  encode: () => Promise.reject(new ProgramError("failed")),
};

async function filesOf(workspaceId: string): Promise<string[]> {
  return (await readdir(path.join(uploadsDir, workspaceId)).catch(() => [])).sort();
}

async function upload(workspaceId: string, bytes: Uint8Array = wavBytes(), fileName = "a.wav") {
  const trackId = await createTrack(workspaceId);
  const result = await uploadTrackAudio(workspaceId, trackId, {
    fileName,
    body: bodyOf(bytes),
  });
  if (!result.ok) throw new Error(result.error);
  return trackId;
}

/** Every other test's WAVs out of the way, so each run sees only its own. */
beforeEach(async () => {
  await db().delete(trackAudio);
});

afterAll(async () => {
  await rm(uploadsDir, { recursive: true, force: true });
});

describe("makeStreamCopies", () => {
  it("makes an MP3 copy of each WAV, one at a time, outside the storage limit", async () => {
    const workspaceId = await createWorkspace();
    const first = await upload(workspaceId);
    const second = await upload(workspaceId);
    const usedBefore = await workspaceUploadBytes(workspaceId);
    const seen: string[] = [];

    expect(await makeStreamCopies({ encoder: fakeEncoder(seen) })).toEqual({ made: 2, failed: 0 });
    expect(seen).toHaveLength(2);

    for (const trackId of [first, second]) {
      const stored = await getTrackAudio(workspaceId, trackId);
      expect(stored?.streamKey).toMatch(new RegExp(`^${workspaceId}/[0-9a-f-]{36}\\.mp3$`));
      expect(stored?.streamSizeBytes).toBe(3 + 111);
    }
    expect(await workspaceUploadBytes(workspaceId)).toBe(usedBefore);
    expect((await filesOf(workspaceId)).filter((name) => name.endsWith(".mp3"))).toHaveLength(2);
    // Nothing left to do.
    expect(await makeStreamCopies({ encoder: fakeEncoder() })).toEqual({ made: 0, failed: 0 });
  });

  it("streams an MP3 upload as it is", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await upload(workspaceId, mp3Bytes());
    expect(await makeStreamCopies({ encoder: fakeEncoder() })).toEqual({ made: 0, failed: 0 });
    expect((await getTrackAudio(workspaceId, trackId))?.streamKey).toBeNull();
  });

  it("streams the copy, with ranges, only to a page that asked for it", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await upload(workspaceId);
    await makeStreamCopies({ encoder: fakeEncoder() });
    const stored = (await getTrackAudio(workspaceId, trackId))!;
    const copySize = stored.streamSizeBytes!;

    const copy = await streamResponse(stored, null, true);
    expect(copy.headers.get("content-type")).toBe("audio/mpeg");
    expect(Number(copy.headers.get("content-length"))).toBe(copySize);
    await copy.body?.cancel();

    const part = await streamResponse(stored, "bytes=10-19", true);
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 10-19/${copySize}`);
    expect((await part.arrayBuffer()).byteLength).toBe(10);

    const original = await streamResponse(stored, null, false);
    expect(original.headers.get("content-type")).toBe("audio/wav");
    expect(Number(original.headers.get("content-length"))).toBe(stored.sizeBytes);
    await original.body?.cancel();

    const view = (await listTrackAudio(workspaceId, [trackId])).get(trackId);
    expect(view?.streamSizeBytes).toBe(copySize);
  });

  it("falls back to the original when the copy is missing from storage", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await upload(workspaceId);
    await makeStreamCopies({ encoder: fakeEncoder() });
    const stored = (await getTrackAudio(workspaceId, trackId))!;
    await rm(path.join(uploadsDir, stored.streamKey!));
    const response = await streamResponse(stored, null, true);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    await response.body?.cancel();
  });

  it("keeps the original streaming when a copy fails, and tries again only at the next start", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await upload(workspaceId);

    expect(await makeStreamCopies({ encoder: failingEncoder })).toEqual({ made: 0, failed: 1 });
    expect(await filesOf(workspaceId)).toHaveLength(1);
    const stored = (await getTrackAudio(workspaceId, trackId))!;
    expect(stored.streamKey).toBeNull();
    // Not every minute: a broken file would keep a core busy for nothing.
    expect(await makeStreamCopies({ encoder: fakeEncoder() })).toEqual({ made: 0, failed: 0 });

    expect(await clearStreamCopyFailures()).toBe(1);
    expect(await makeStreamCopies({ encoder: fakeEncoder() })).toEqual({ made: 1, failed: 0 });
  });

  it("deletes a copy whose upload was removed while it was made", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await upload(workspaceId);
    const encoder: StreamEncoder = {
      formats: ALL,
      encode: async (job) => {
        await fakeEncoder().encode(job);
        await removeTrackAudio(workspaceId, trackId);
        return null;
      },
    };
    expect(await makeStreamCopies({ encoder })).toEqual({ made: 0, failed: 0 });
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("deletes the copy with the upload, and when the upload is replaced", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await upload(workspaceId);
    await makeStreamCopies({ encoder: fakeEncoder() });
    expect(await filesOf(workspaceId)).toHaveLength(2);

    const replaced = await uploadTrackAudio(workspaceId, trackId, {
      fileName: "b.wav",
      body: bodyOf(wavBytes(800)),
    });
    expect(replaced.ok).toBe(true);
    expect(await filesOf(workspaceId)).toHaveLength(1);
    expect((await getTrackAudio(workspaceId, trackId))?.streamKey).toBeNull();

    await makeStreamCopies({ encoder: fakeEncoder() });
    expect(await filesOf(workspaceId)).toHaveLength(2);
    expect(await removeTrackAudio(workspaceId, trackId)).toEqual({ ok: true });
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("stops between files once its time is up, and when the worker stops", async () => {
    const workspaceId = await createWorkspace();
    await upload(workspaceId);
    await upload(workspaceId);
    let clock = 0;
    const slowEncoder: StreamEncoder = {
      formats: ALL,
      encode: async (job) => {
        clock += 1000;
        return fakeEncoder().encode(job);
      },
    };
    const now = () => new Date(clock);
    expect(await makeStreamCopies({ encoder: slowEncoder, now, budgetMs: 500 })).toEqual({
      made: 1,
      failed: 0,
    });

    const controller = new AbortController();
    controller.abort();
    expect(await makeStreamCopies({ encoder: slowEncoder, signal: controller.signal })).toEqual({
      made: 0,
      failed: 0,
    });
  });

  it("does not count a copy cut off by the worker stopping as a failure", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await upload(workspaceId);
    const controller = new AbortController();
    const stopped: StreamEncoder = {
      formats: ALL,
      encode: async ({ output }) => {
        await writeFile(output, "half");
        controller.abort();
        throw new ProgramError("stopped");
      },
    };
    expect(await makeStreamCopies({ encoder: stopped, signal: controller.signal })).toEqual({
      made: 0,
      failed: 0,
    });
    expect(await filesOf(workspaceId)).toHaveLength(1);
    expect(await makeStreamCopies({ encoder: fakeEncoder() })).toEqual({ made: 1, failed: 0 });
    expect((await getTrackAudio(workspaceId, trackId))?.streamKey).not.toBeNull();
  });
});

describe("removeLeftoverEncodings", () => {
  it("removes half-made copies a crash left behind, and nothing else", async () => {
    const workspaceDir = path.join(uploadsDir, "33333333-3333-4333-8333-333333333333");
    await mkdir(workspaceDir, { recursive: true });
    const old = path.join(workspaceDir, "44444444-4444-4444-8444-444444444444.mp3.encoding");
    const fresh = path.join(workspaceDir, "55555555-5555-4555-8555-555555555555.mp3.encoding");
    const upload = path.join(workspaceDir, "66666666-6666-4666-8666-666666666666.wav");
    for (const file of [old, fresh, upload]) await writeFile(file, "x");
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(old, twoHoursAgo, twoHoursAgo);
    await utimes(upload, twoHoursAgo, twoHoursAgo);

    expect(await removeLeftoverEncodings()).toBe(1);
    expect((await readdir(workspaceDir)).sort()).toEqual(
      [path.basename(fresh), path.basename(upload)].sort(),
    );
  });

  const levels: Waveform = {
    peaks: Array.from({ length: audioLimits.peaks }, () => 0.5),
    durationMs: 1000,
  };
  /** Stands in for audiowmark and LAME: gives the waveform it drew as well. */
  const drawingEncoder = (drawn: Waveform, seen: string[] = []): StreamEncoder => ({
    formats: ALL,
    encode: async (job) => {
      await fakeEncoder(seen).encode(job);
      return drawn;
    },
  });
  const master = noiseWav(1);

  it.each([
    ["flac", flacFrom(master), "audio/flac"],
    ["aiff", aiffFrom(master), "audio/aiff"],
  ])(
    "makes a copy of a %s, with the waveform its browser did not send",
    async (kind, bytes, type) => {
      const workspaceId = await createWorkspace();
      const trackId = await upload(workspaceId, bytes, `night.${kind}`);
      const before = (await getTrackAudio(workspaceId, trackId))!;
      expect(before.contentType).toBe(type);
      expect(before.storageKey.endsWith(`.${kind}`)).toBe(true);
      expect(before.peaks).toBeNull();

      expect(await makeStreamCopies({ encoder: drawingEncoder(levels) })).toEqual({
        made: 1,
        failed: 0,
      });
      const after = (await getTrackAudio(workspaceId, trackId))!;
      expect(after.streamKey).not.toBeNull();
      expect(after).toMatchObject(levels);
      // Only the upload counts, never the copy.
      expect(await workspaceUploadBytes(workspaceId)).toBe(bytes.length);
      expect(await removeTrackAudio(workspaceId, trackId)).toEqual({ ok: true });
      expect(await filesOf(workspaceId)).toEqual([]);
    },
  );

  it("keeps the waveform the browser sent, and never saves a broken one", async () => {
    const workspaceId = await createWorkspace();
    const [drawn, undrawn] = [
      await upload(workspaceId, flacFrom(master), "a.flac"),
      await upload(workspaceId, flacFrom(master), "b.flac"),
    ];
    const sent = { peaks: levels.peaks.map(() => 0.25), durationMs: 990 };
    const { id } = (await getTrackAudio(workspaceId, drawn))!;
    await saveWaveform(workspaceId, drawn, id, sent);
    await makeStreamCopies({
      encoder: drawingEncoder({ ...levels, peaks: levels.peaks.map(() => Number.NaN) }),
    });
    expect(await getTrackAudio(workspaceId, drawn)).toMatchObject(sent);
    const other = await getTrackAudio(workspaceId, undrawn);
    expect(other).toMatchObject({ peaks: null, durationMs: null });
    expect(other?.streamKey).not.toBeNull();
  });

  it("makes the copy of an AIFF first: nobody can hear it before", async () => {
    const workspaceId = await createWorkspace();
    await upload(workspaceId);
    const aiff = await upload(workspaceId, aiffFrom(master), "night.aiff");
    const seen: string[] = [];
    await makeStreamCopies({ encoder: fakeEncoder(seen) });
    const stored = await getTrackAudio(workspaceId, aiff);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.endsWith(stored?.storageKey ?? "?")).toBe(true);
  });

  it("never streams an AIFF itself, before its copy, after a failure, or without the copy", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await upload(workspaceId, aiffFrom(master), "night.aiff");
    const stored = async () => (await getTrackAudio(workspaceId, trackId))!;
    for (const wanted of [true, false]) {
      expect((await streamResponse(await stored(), null, wanted)).status).toBe(404);
    }
    expect(await makeStreamCopies({ encoder: failingEncoder })).toEqual({ made: 0, failed: 1 });
    expect(playbackOf(await stored())).toBe("failed");
    expect((await streamResponse(await stored(), null, true)).status).toBe(404);
    expect(await filesOf(workspaceId)).toHaveLength(1);

    await clearStreamCopyFailures();
    await makeStreamCopies({ encoder: fakeEncoder() });
    const copied = await stored();
    for (const wanted of [true, false]) {
      const response = await streamResponse(copied, null, wanted);
      expect(response.headers.get("content-type")).toBe("audio/mpeg");
      await response.body?.cancel();
    }
    await rm(path.join(uploadsDir, copied.streamKey!));
    expect((await streamResponse(copied, null, true)).status).toBe(404);
  });

  it("tells the artist where the server has no programs to unpack a file", async () => {
    const workspaceId = await createWorkspace();
    const wav = await upload(workspaceId);
    const aiff = await upload(workspaceId, aiffFrom(master), "night.aiff");
    const flac = await upload(workspaceId, flacFrom(master), "night.flac");
    expect(await makeStreamCopies({ encoder: null })).toEqual({ made: 0, failed: 2 });
    const stateOf = async (trackId: string) => {
      const audio = (await getTrackAudio(workspaceId, trackId))!;
      return [audio.streamFailed, playbackOf(audio)];
    };
    expect(await stateOf(wav)).toEqual([false, "ready"]);
    expect(await stateOf(aiff)).toEqual([true, "failed"]);
    // The FLAC itself is streamed meanwhile.
    expect(await stateOf(flac)).toEqual([true, "ready"]);
    // LAME alone still serves the WAV.
    expect(await makeStreamCopies({ encoder: { ...fakeEncoder(), formats: ["wav"] } })).toEqual({
      made: 1,
      failed: 0,
    });
  });
});
