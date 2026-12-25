import { mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findFlacPacker, type FlacPacker } from "@/server/audio/flac-packer";
import { aiffChunk, aiffFrom } from "./generated-formats";
import { noiseWav } from "./generated-sound";

/*
 * Uploads kept as FLAC, with the real flac, which both images ship. Without it
 * this fails on purpose: a skipped check would look like a passed one.
 */

let packer: FlacPacker;
let dir: string;
beforeAll(async () => {
  const found = await findFlacPacker(process.env.PATH);
  if (!found) throw new Error("flac is not installed: run the marks-check image");
  packer = found;
  dir = await mkdtemp(path.join(tmpdir(), "flac-packer-check-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** The WAV with a chunk that flac does not know, as studio programs add. */
function withExtraChunk(wav: Buffer): Buffer {
  const data = Buffer.from("a note from the studio!!");
  const chunk = Buffer.alloc(8);
  chunk.write("note", 0, "latin1");
  chunk.writeUInt32LE(data.length, 4);
  const out = Buffer.concat([wav, chunk, data]);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
}

/** The same header with the sound called 32-bit float. */
function asFloat(wav: Buffer): Buffer {
  const out = Buffer.from(wav);
  out.writeUInt16LE(3, 20);
  out.writeUInt16LE(32, 34);
  out.writeUInt16LE(out.readUInt16LE(22) * 4, 32);
  out.writeUInt32LE(out.readUInt32LE(24) * out.readUInt16LE(32), 28);
  return out;
}

const sample = noiseWav(4);
const deep = noiseWav(4, { sampleRate: 48_000, bits: 24 });

describe.each([
  ["16-bit WAV", sample],
  ["24-bit 48 kHz WAV", deep],
  ["WAV with an unknown chunk", withExtraChunk(sample)],
  ["16-bit AIFF", aiffFrom(sample)],
  [
    "24-bit AIFF with a name",
    aiffFrom(deep, { before: [aiffChunk("NAME", Buffer.from("Night"))] }),
  ],
])("a %s", (_, bytes) => {
  it("comes back out of its FLAC byte for byte, as a new file", async () => {
    // Work files have no ending, so the program must go by what is in them.
    const [input, packed, unpacked] = ["in", "packed", "unpacked"].map((name) =>
      path.join(dir, name),
    ) as [string, string, string];
    await writeFile(input, bytes);
    const longAgo = new Date("2026-01-01T00:00:00Z");
    await utimes(input, longAgo, longAgo);

    await packer.pack({ input, output: packed });
    expect((await readFile(packed)).subarray(0, 4).toString("latin1")).toBe("fLaC");
    await utimes(packed, longAgo, longAgo);
    await packer.unpack({ input: packed, output: unpacked });
    expect((await readFile(unpacked)).equals(bytes)).toBe(true);
    // Unpacked files are deleted by age: an old one would go while it is sent.
    expect(Date.now() - (await stat(unpacked)).mtimeMs).toBeLessThan(60 * 60 * 1000);
  });
});

it.each([
  ["32-bit float WAV", asFloat(sample)],
  ["WAV with something after its end", Buffer.concat([sample, Buffer.from("junkjunkjunk")])],
  ["file that is no audio", Buffer.from("not audio at all")],
])("refuses a %s, so that it stays as it was uploaded", async (_, bytes) => {
  const input = path.join(dir, "refused");
  await writeFile(input, bytes);
  await expect(packer.pack({ input, output: path.join(dir, "out") })).rejects.toThrow();
});
