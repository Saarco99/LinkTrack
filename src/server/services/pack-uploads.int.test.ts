import { access, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import { aiffFrom, flacFrom } from "@tests/marks/generated-formats";
import { createFakePacker } from "@tests/support/fake-packer";
import { quietWav } from "@tests/support/fake-marking";
import type { FlacPacker } from "@/server/audio/flac-packer";
import { ProgramError } from "@/server/audio/programs";
import type { StreamEncoder } from "@/server/audio/stream-encoder";
import { db } from "@/server/db/client";
import { trackAudio } from "@/server/db/schema";
import { audioLimits } from "@/server/domain/audio";
import { workspaceUploadBytes } from "@/server/repositories/storage-usage";
import { getTrackAudio, saveWaveform } from "@/server/repositories/track-audio";
import { packedKeyOf, uploadPath } from "@/server/storage/uploads";
import { packUploads, type PackDeps } from "./pack-uploads";
import { makeStreamCopies } from "./stream-copies";
import { removeTrackAudio, streamResponse, uploadTrackAudio } from "./track-audio";

const uploadsDir = process.env.UPLOADS_DIR ?? "";
const HOUR = 60 * 60 * 1000;
const START = new Date();
const later = (hours: number) => () => new Date(START.getTime() + hours * HOUR);
const plenty = async () => 1024 ** 4;

const encoder: StreamEncoder = {
  formats: ["wav", "flac", "aiff"],
  encode: async ({ output }) => {
    await writeFile(output, "ID3 a lighter copy");
    return null;
  },
};

const pack = (deps: Partial<PackDeps> = {}) =>
  packUploads({ packer: createFakePacker(), now: later(25), freeBytes: plenty, ...deps });

const NOTHING = { packed: 0, kept: 0, removed: 0 };

const waveform = (values: number) => ({
  peaks: Array.from({ length: values }, () => 0.5),
  durationMs: 1000,
});

async function upload(
  bytes: Buffer = quietWav(),
  options: { copy?: boolean; peaks?: number } = {},
) {
  const workspaceId = await createWorkspace();
  const trackId = await createTrack(workspaceId);
  const result = await uploadTrackAudio(workspaceId, trackId, {
    fileName: "night.wav",
    body: new Blob([new Uint8Array(bytes)]).stream(),
  });
  if (!result.ok) throw new Error(result.error);
  const peaks = options.peaks ?? audioLimits.peaks;
  if (peaks > 0) await saveWaveform(workspaceId, trackId, result.id, waveform(peaks));
  if (options.copy !== false) await makeStreamCopies({ encoder });
  const stored = async () => (await getTrackAudio(workspaceId, trackId))!;
  const files = async () =>
    (await readdir(path.join(uploadsDir, workspaceId))).map((name) => path.extname(name)).sort();
  return { workspaceId, trackId, stored, files };
}

const workFiles = () => readdir(path.join(uploadsDir, ".marked", "work")).catch(() => []);
const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

beforeEach(async () => {
  await db().delete(trackAudio);
});
afterAll(() => rm(uploadsDir, { recursive: true, force: true }));

describe("packUploads", () => {
  it.each([
    ["WAV", quietWav(), ".wav"],
    ["AIFF", aiffFrom(quietWav()), ".aiff"],
  ])("keeps a %s as FLAC, and removes the upload a day later", async (_, bytes, ending) => {
    const { workspaceId, stored, files } = await upload(bytes);
    const counted = await workspaceUploadBytes(workspaceId);

    expect(await pack()).toEqual({ packed: 1, kept: 0, removed: 0 });
    const packed = await stored();
    expect(packed.packedAt).toEqual(later(25)());
    // Whoever is reading the upload at this moment can finish.
    expect(await files()).toEqual([ending, ".flac", ".mp3"].sort());
    expect(await pack({ now: later(48) })).toEqual(NOTHING);

    expect(await pack({ now: later(49.1) })).toEqual({ packed: 0, kept: 0, removed: 1 });
    expect(await files()).toEqual([".flac", ".mp3"]);
    expect((await stored()).originalRemovedAt).not.toBeNull();
    expect(await pack({ now: later(72) })).toEqual(NOTHING);
    expect(await workFiles()).toEqual([]);

    // The artist sees, and is charged for, the file they uploaded.
    expect((await stored()).sizeBytes).toBe(bytes.length);
    expect(await workspaceUploadBytes(workspaceId)).toBe(counted);
  });

  it("waits a day, and for the stream copy", async () => {
    await upload();
    expect(await pack({ now: later(23) })).toEqual(NOTHING);
    await db().delete(trackAudio);
    await upload(quietWav(), { copy: false });
    expect(await pack()).toEqual(NOTHING);
  });

  it("waits for the waveform, which may still be drawn from the upload", async () => {
    // The tab closed before it was saved, and one from before December 2026.
    for (const peaks of [0, 800]) {
      const { workspaceId, trackId, stored } = await upload(quietWav(), { peaks });
      expect(await pack()).toEqual(NOTHING);
      await saveWaveform(workspaceId, trackId, (await stored()).id, waveform(audioLimits.peaks));
      expect(await pack()).toMatchObject({ packed: 1 });
      await db().delete(trackAudio);
    }
  });

  it("leaves a FLAC alone, and everything without the program", async () => {
    await upload(flacFrom(quietWav()));
    expect(await pack()).toEqual(NOTHING);
    await upload();
    expect(await pack({ packer: null })).toEqual(NOTHING);
  });

  it.each<[string, Partial<FlacPacker>]>([
    ["cannot be packed", { pack: () => Promise.reject(new ProgramError("failed")) }],
    [
      "gets no smaller",
      { pack: async ({ input, output }) => writeFile(output, await readFile(input)) },
    ],
    [
      "comes back out with one byte changed",
      {
        unpack: async (job) => {
          await createFakePacker().unpack(job);
          const bytes = await readFile(job.output);
          bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;
          await writeFile(job.output, bytes);
        },
      },
    ],
  ])("keeps a file that %s as it was, and does not try again", async (_, broken) => {
    const { stored, files } = await upload();
    const packer = { ...createFakePacker(), ...broken };
    expect(await pack({ packer })).toEqual({ packed: 0, kept: 1, removed: 0 });
    expect((await stored()).packedAt).toBeNull();
    expect(await files()).toEqual([".mp3", ".wav"]);
    expect(await workFiles()).toEqual([]);
    expect(await pack({ now: later(48) })).toEqual(NOTHING);
    expect(await files()).toEqual([".mp3", ".wav"]);
  });

  it("goes on with the same file after the worker stopped half-way", async () => {
    const { files } = await upload();
    const controller = new AbortController();
    const packer: FlacPacker = {
      ...createFakePacker(),
      unpack: async () => {
        controller.abort();
        throw new ProgramError("stopped");
      },
    };
    expect(await pack({ packer, signal: controller.signal })).toEqual(NOTHING);
    expect(await files()).toEqual([".mp3", ".wav"]);
    expect(await pack()).toEqual({ packed: 1, kept: 0, removed: 0 });
  });

  it("does nothing on a disk that is nearly full, and tries again later", async () => {
    await upload();
    expect(await pack({ freeBytes: async () => 1024 ** 3 })).toEqual(NOTHING);
    expect(await pack()).toMatchObject({ packed: 1 });
  });

  it("leaves nothing behind when the track loses the file meanwhile", async () => {
    const { workspaceId, trackId, files } = await upload();
    const packer: FlacPacker = {
      ...createFakePacker(),
      unpack: async (job) => {
        await createFakePacker().unpack(job);
        // Its digest is compared after this; only the row is gone by then.
        await db().delete(trackAudio).where(eq(trackAudio.trackId, trackId));
      },
    };
    expect(await pack({ packer })).toEqual(NOTHING);
    expect(await files()).toEqual([".mp3", ".wav"]);
    expect(await removeTrackAudio(workspaceId, trackId)).toEqual({ ok: false, error: "not_found" });
  });

  it("goes when the artist removes the track's file, before and after the upload went", async () => {
    for (const hours of [25, 50]) {
      const { workspaceId, trackId, files } = await upload();
      await pack();
      await pack({ now: later(hours) });
      expect(await removeTrackAudio(workspaceId, trackId)).toEqual({ ok: true });
      expect(await files()).toEqual([]);
    }
  });

  it("keeps the upload when the FLAC is not as it was saved", async () => {
    const { stored, files } = await upload();
    await pack();
    await writeFile(uploadPath(packedKeyOf((await stored()).storageKey)!), "cut off");
    expect(await pack({ now: later(50) })).toEqual(NOTHING);
    expect(await files()).toContain(".wav");
    expect((await stored()).packedAt).toBeNull();
    expect(await pack({ now: later(51) })).toEqual(NOTHING);
  });

  it("streams the copy as before, and the FLAC only where nothing else is left", async () => {
    const { stored } = await upload();
    await pack();
    // A page from before the copy goes on with the upload while it is there.
    const early = await streamResponse(await stored(), null, false);
    expect(early.headers.get("content-type")).toBe("audio/wav");
    await early.body?.cancel();

    await pack({ now: later(50) });
    const audio = await stored();
    expect(await exists(uploadPath(audio.storageKey))).toBe(false);
    const type = async (copyWanted: boolean) => {
      const response = await streamResponse(audio, null, copyWanted);
      await response.body?.cancel();
      return [response.status, response.headers.get("content-type")];
    };
    expect(await type(true)).toEqual([200, "audio/mpeg"]);
    expect(await type(false)).toEqual([200, "audio/flac"]);
    await rm(uploadPath(audio.streamKey!));
    expect(await type(true)).toEqual([200, "audio/flac"]);
  });
});
