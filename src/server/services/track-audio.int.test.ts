import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createTrack, createWorkspace } from "../../../tests/integration/fixtures";
import { audioLimits } from "@/server/domain/audio";
import { aiffFrom, flacFrom } from "@tests/marks/generated-formats";
import { noiseWav } from "@tests/marks/generated-sound";
import { getTrackAudio, listTrackAudio, saveWaveform } from "@/server/repositories/track-audio";
import { audioResponse, removeTrackAudio, storageUsage, uploadTrackAudio } from "./track-audio";

const uploadsDir = process.env.UPLOADS_DIR ?? "";

function bodyOf(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

function wavBytes(dataBytes = 64): Uint8Array {
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write("WAVE", 8);
  for (let index = 44; index < wav.length; index += 1) wav[index] = index % 251;
  return wav;
}

async function filesOf(workspaceId: string): Promise<string[]> {
  try {
    return await readdir(path.join(uploadsDir, workspaceId));
  } catch {
    return [];
  }
}

afterAll(async () => {
  await rm(uploadsDir, { recursive: true, force: true });
});

describe("uploadTrackAudio", () => {
  it("stores a WAV split across chunks, then streams it back with ranges", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId);
    const wav = wavBytes();
    // The format check spans chunks: the first one is shorter than the header.
    const result = await uploadTrackAudio(workspaceId, trackId, {
      fileName: "Night Drive (Master).wav",
      body: bodyOf(wav.subarray(0, 5), wav.subarray(5, 30), wav.subarray(30)),
    });
    expect(result.ok).toBe(true);

    const stored = await getTrackAudio(workspaceId, trackId);
    expect(stored).toMatchObject({
      originalName: "Night Drive (Master).wav",
      contentType: "audio/wav",
      sizeBytes: wav.length,
      peaks: null,
    });
    expect(stored?.storageKey.startsWith(`${workspaceId}/`)).toBe(true);
    expect(await filesOf(workspaceId)).toHaveLength(1);

    const whole = await audioResponse(stored!, null);
    expect(whole.status).toBe(200);
    expect(Buffer.from(await whole.arrayBuffer())).toEqual(Buffer.from(wav));

    const part = await audioResponse(stored!, "bytes=40-49");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 40-49/${wav.length}`);
    expect(Buffer.from(await part.arrayBuffer())).toEqual(Buffer.from(wav.subarray(40, 50)));

    expect((await audioResponse(stored!, `bytes=${wav.length}-`)).status).toBe(416);
  });

  it("refuses files that are not audio, too large or for another workspace's track", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId);
    const otherWorkspace = await createWorkspace();

    const pdf = new TextEncoder().encode("%PDF-1.7 not audio at all");
    expect(
      await uploadTrackAudio(workspaceId, trackId, { fileName: "a.mp3", body: bodyOf(pdf) }),
    ).toEqual({ ok: false, error: "not_audio" });
    expect(
      await uploadTrackAudio(workspaceId, trackId, { fileName: null, body: bodyOf() }),
    ).toEqual({ ok: false, error: "empty" });
    expect(
      await uploadTrackAudio(otherWorkspace, trackId, {
        fileName: "a.wav",
        body: bodyOf(wavBytes()),
      }),
    ).toEqual({ ok: false, error: "not_found" });

    const big = new Uint8Array(16 * 1024 * 1024);
    big.set(wavBytes(), 0);
    const chunks = Array.from(
      { length: Math.ceil(audioLimits.maxBytes / big.length) + 1 },
      () => big,
    );
    expect(
      await uploadTrackAudio(workspaceId, trackId, { fileName: "a.wav", body: bodyOf(...chunks) }),
    ).toEqual({ ok: false, error: "too_large" });

    // Nothing was kept, not even a partial file.
    expect(await filesOf(workspaceId)).toEqual([]);
    expect(await getTrackAudio(workspaceId, trackId)).toBeNull();
  });

  it("knows a file by what is in it, not by its name", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId);
    const master = noiseWav(1);
    for (const [bytes, contentType] of [
      [flacFrom(master), "audio/flac"],
      [aiffFrom(master), "audio/aiff"],
      [aiffFrom(master, { compression: "sowt" }), "audio/aiff"],
    ] as const) {
      const result = await uploadTrackAudio(workspaceId, trackId, {
        fileName: "night.wav",
        body: bodyOf(bytes),
      });
      expect(result.ok).toBe(true);
      const stored = await getTrackAudio(workspaceId, trackId);
      expect(stored).toMatchObject({ contentType, sizeBytes: bytes.length });
      const whole = await audioResponse(stored!, null);
      expect(whole.headers.get("content-type")).toBe(contentType);
      expect(Buffer.from(await whole.arrayBuffer()).equals(bytes)).toBe(true);
      // The one before it is gone.
      expect(await filesOf(workspaceId)).toHaveLength(1);
      expect(await storageUsage(workspaceId)).toMatchObject({ usedBytes: bytes.length });
    }
  });

  it("refuses damaged files and kinds nobody can hear, and keeps the file there was", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId);
    const master = noiseWav(1);
    await uploadTrackAudio(workspaceId, trackId, { fileName: "a.wav", body: bodyOf(wavBytes()) });
    const kept = await getTrackAudio(workspaceId, trackId);
    for (const [bytes, error] of [
      [flacFrom(master).subarray(0, 60_000), "damaged"],
      [aiffFrom(master).subarray(0, 60_000), "damaged"],
      [Buffer.from("fLaC and nothing more"), "damaged"],
      [aiffFrom(master, { compression: "ima4" }), "unsupported"],
      [aiffFrom(master, { channels: 6 }), "unsupported"],
      [flacFrom(master, { frames: 44_100 * 60 * 60 * 3 }), "too_long"],
    ] as const) {
      expect(
        await uploadTrackAudio(workspaceId, trackId, { fileName: "b.flac", body: bodyOf(bytes) }),
      ).toEqual({ ok: false, error });
      expect(await filesOf(workspaceId)).toHaveLength(1);
    }
    expect(await getTrackAudio(workspaceId, trackId)).toEqual(kept);
  });

  it("keeps each workspace within its storage limit", async () => {
    const workspaceId = await createWorkspace();
    const first = await createTrack(workspaceId);
    const second = await createTrack(workspaceId);
    const limit = 2 * wavBytes(1000).length;
    const upload = (trackId: string, dataBytes: number) =>
      uploadTrackAudio(
        workspaceId,
        trackId,
        { fileName: "a.wav", body: bodyOf(wavBytes(dataBytes)) },
        limit,
      );

    expect(await upload(first, 1000)).toMatchObject({ ok: true });
    expect(await upload(second, 1000)).toMatchObject({ ok: true });
    expect(await storageUsage(workspaceId)).toMatchObject({ usedBytes: limit });

    // Full: a new file is refused before it is read, and nothing is kept.
    const third = await createTrack(workspaceId);
    expect(await upload(third, 10)).toEqual({ ok: false, error: "storage_full" });
    expect(await getTrackAudio(workspaceId, third)).toBeNull();

    // Replacing frees the old file's room, but not more than it had.
    expect(await upload(first, 900)).toMatchObject({ ok: true });
    expect(await upload(second, 1200)).toEqual({ ok: false, error: "storage_full" });
    expect(await upload(second, 1100)).toMatchObject({ ok: true });
    expect(await filesOf(workspaceId)).toHaveLength(2);

    // Another workspace's files never count, and no limit means no limit.
    const other = await createWorkspace();
    const otherTrack = await createTrack(other);
    expect(
      await uploadTrackAudio(
        other,
        otherTrack,
        { fileName: "a.wav", body: bodyOf(wavBytes(5000)) },
        null,
      ),
    ).toMatchObject({ ok: true });
  });

  it("replaces the old file, keeps a late waveform off the new one, and removes", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId);
    const first = await uploadTrackAudio(workspaceId, trackId, {
      fileName: "v1.wav",
      body: bodyOf(wavBytes()),
    });
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3]);
    const second = await uploadTrackAudio(workspaceId, trackId, {
      fileName: "v2.mp3",
      body: bodyOf(mp3),
    });
    if (!first.ok || !second.ok) throw new Error("uploads failed");

    expect(await filesOf(workspaceId)).toHaveLength(1);
    const waveform = { peaks: new Array<number>(audioLimits.peaks).fill(0.5), durationMs: 1000 };
    expect(await saveWaveform(workspaceId, trackId, first.id, waveform)).toBe(false);
    expect(await saveWaveform(workspaceId, trackId, second.id, waveform)).toBe(true);
    const listed = await listTrackAudio(workspaceId, [trackId]);
    expect(listed.get(trackId)).toMatchObject({
      originalName: "v2.mp3",
      contentType: "audio/mpeg",
      durationMs: 1000,
    });

    expect(await removeTrackAudio(workspaceId, trackId)).toEqual({ ok: true });
    expect(await filesOf(workspaceId)).toEqual([]);
    expect(await removeTrackAudio(workspaceId, trackId)).toEqual({ ok: false, error: "not_found" });
  });
});
