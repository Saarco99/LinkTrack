import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { quietMp3 } from "@tests/support/quiet-mp3";
import { cutMp3 } from "./mp3-part";

const FRAME_BYTES = 417;
const FRAMES_A_SECOND = 44_100 / 1152;

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "mp3-part-"));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

/** Every frame holds its own number, so that a part says where it comes from. */
function numbered(seconds: number): Buffer {
  const file = quietMp3(seconds);
  for (let at = 0; at < file.length; at += FRAME_BYTES) {
    file.writeUInt32BE(at / FRAME_BYTES, at + 100);
  }
  return file;
}
const secondsOf = (part: Buffer) => part.length / FRAME_BYTES / FRAMES_A_SECOND;
const beginsAt = (part: Buffer) => part.readUInt32BE(100) / FRAMES_A_SECOND;

let files = 0;
async function cut(
  bytes: Buffer,
  startSeconds: number,
  { seconds = 45, durationMs = null }: { seconds?: number; durationMs?: number | null } = {},
) {
  files += 1;
  const file = path.join(folder, `${files}.mp3`);
  await writeFile(file, bytes);
  return cutMp3(file, { startSeconds, seconds }, durationMs);
}

describe("a part of an MP3", () => {
  it.each([null, 180_000])("is whole frames from that place (length %s)", async (durationMs) => {
    const part = (await cut(numbered(180), 60, { durationMs }))!;
    expect([part[0], part[1]]).toEqual([0xff, 0xfb]);
    expect(part.length % FRAME_BYTES).toBe(0);
    expect(beginsAt(part)).toBeCloseTo(60, 0);
    expect(secondsOf(part)).toBeCloseTo(45, 0);
  });

  it("ends with the file", async () => {
    const part = (await cut(numbered(60), 30))!;
    expect(beginsAt(part)).toBeCloseTo(30, 0);
    expect(secondsOf(part)).toBeCloseTo(30, 0);
  });

  it("looks past the tag with the title and the cover", async () => {
    const tag = Buffer.alloc(10 + 300_000, 0xff);
    // The size is written with seven bits in each byte.
    tag.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 300_000 >> 14, (300_000 >> 7) & 0x7f, 300_000 & 0x7f]);
    const part = (await cut(Buffer.concat([tag, numbered(120)]), 20, { durationMs: 120_000 }))!;
    expect(beginsAt(part)).toBeCloseTo(20, 0);
    expect(secondsOf(part)).toBeCloseTo(45, 0);
  });

  it("leaves out the frame that says how long the whole file is", async () => {
    const file = numbered(90);
    file.write("Info", 21);
    expect((await cut(file, 0))!.readUInt32BE(100)).toBe(1);
  });

  it("is nothing of a file that is no MP3, or past its end", async () => {
    expect(await cut(Buffer.alloc(100_000, 7), 0)).toBeNull();
    expect(await cut(Buffer.alloc(0), 0)).toBeNull();
    expect(await cut(numbered(10), 60)).toBeNull();
  });
});
