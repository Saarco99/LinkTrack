import { describe, expect, it } from "vitest";
import { aiffChunk, aiffForm, aiffFrom, flacFrom } from "@tests/marks/generated-formats";
import { noiseWav, wavOf } from "@tests/marks/generated-sound";
import { checkUpload } from "./upload-check";
import type { AudioFormat } from "./audio";

const check = (format: AudioFormat, file: Uint8Array) =>
  checkUpload(format, file.length, (offset, length) =>
    Promise.resolve(file.subarray(offset, offset + length)),
  );

const wav = noiseWav(1);

describe("checkUpload", () => {
  it("lets whole FLAC and AIFF files through", async () => {
    expect(await check("flac", flacFrom(wav))).toEqual({ ok: true, format: "flac" });
    expect(await check("aiff", aiffFrom(wav))).toEqual({ ok: true, format: "aiff" });
  });

  it("leaves WAV and MP3 files to the browser and LAME, as before", async () => {
    expect(await check("wav", Buffer.from("RIFF0000WAVE"))).toEqual({ ok: true, format: "wav" });
    expect(await check("mp3", Buffer.from("ID3"))).toEqual({ ok: true, format: "mp3" });
  });

  it("knows a FLAC behind the tag of an MP3", async () => {
    const tag = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20, ...Buffer.alloc(20)]);
    expect(await check("mp3", Buffer.concat([tag, flacFrom(wav)]))).toEqual({
      ok: true,
      format: "flac",
    });
    expect(await check("mp3", Buffer.concat([tag, flacFrom(wav).subarray(0, 9000)]))).toEqual({
      ok: false,
      problem: "damaged",
    });
  });

  // Stored as an MP3 it would go to listeners as it is, and no browser plays it.
  it("refuses a WAV or AIFF behind the tag of an MP3", async () => {
    const tag = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20, ...Buffer.alloc(20)]);
    for (const sound of [wav, aiffFrom(wav)]) {
      expect(await check("mp3", Buffer.concat([tag, sound]))).toEqual({
        ok: false,
        problem: "unsupported",
      });
    }
  });

  it("refuses damaged files and kinds it cannot read", async () => {
    expect(await check("flac", flacFrom(wav).subarray(0, 50_000))).toEqual({
      ok: false,
      problem: "damaged",
    });
    expect(await check("aiff", aiffFrom(wav, { compression: "ima4" }))).toEqual({
      ok: false,
      problem: "unsupported",
    });
  });

  // A small file can stand for hours of silence, which would fill the disk.
  it("refuses a FLAC that holds far more sound than its size says", async () => {
    const silence = flacFrom(
      wavOf(Buffer.alloc(4 * 44_100), { channels: 2, sampleRate: 44_100, bits: 16 }),
      { frames: 44_100 * 60 * 60 * 2 },
    );
    expect(await check("flac", silence)).toEqual({ ok: false, problem: "too_long" });
  });

  it("refuses an AIFF or FLAC of more than three hours, however small its samples", async () => {
    const fields = { channels: 1, sampleRate: 8000, bits: 16 };
    const threeHours = 3 * 60 * 60 * 8000;
    const flac = flacFrom(wavOf(Buffer.alloc(2 * 8000), fields), { frames: threeHours + 1 });
    expect(await check("flac", flac)).toEqual({ ok: false, problem: "too_long" });
    for (const [samples, expected] of [
      [threeHours, { ok: true, format: "aiff" }],
      [threeHours + 1, { ok: false, problem: "too_long" }],
    ] as const) {
      // Only the start of the file is ever read, so the sound itself need not be there.
      const start = aiffFrom(wavOf(Buffer.alloc(200), fields), { frames: samples });
      const soundSize = start.indexOf("SSND") + 4;
      start.writeUInt32BE(8 + 2 * samples, soundSize);
      const result = await checkUpload("aiff", soundSize + 12 + 2 * samples, (offset, length) =>
        Promise.resolve(start.subarray(offset, offset + length)),
      );
      expect(result).toEqual(expected);
    }
  });

  // The web process does this for everyone who uploads, so a crafted file must stay cheap.
  it.each([
    [
      "an AIFF of nothing but empty chunks",
      "aiff",
      aiffForm(
        "AIFF",
        Array.from({ length: 50_000 }, () => aiffChunk("JUNK", Buffer.alloc(0))),
      ),
    ],
    [
      "a FLAC of nothing but empty fields, behind an MP3's tag",
      "mp3",
      Buffer.concat([
        Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]),
        flacFrom(wav).subarray(0, 4),
        Buffer.from([0]),
        flacFrom(wav).subarray(5, 42),
        Buffer.alloc(400_000),
      ]),
    ],
    [
      "an MP3 of nothing but tags",
      "mp3",
      Buffer.from("ID3\x04\0\0\0\0\0\0".repeat(50_000), "latin1"),
    ],
  ] as const)("looks at a few small parts of %s", async (_, format, file) => {
    const parts: number[] = [];
    await checkUpload(format, file.length, (offset, length) => {
      parts.push(length);
      return Promise.resolve(file.subarray(offset, offset + length));
    });
    expect(parts.length).toBeLessThan(300);
    expect(Math.max(...parts)).toBeLessThan(100);
  });
});
