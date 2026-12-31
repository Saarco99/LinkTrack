import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { quietMp3 } from "@tests/support/quiet-mp3";
import { findMp3Part, mp3Kbits } from "./mp3-part";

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
async function cut(bytes: Buffer, startSeconds: number, seconds = 45) {
  files += 1;
  const file = path.join(folder, `${files}.mp3`);
  await writeFile(file, bytes);
  const place = await findMp3Part(file, { startSeconds, seconds });
  return place && (await readFile(file)).subarray(place.start, place.end);
}
/** An ID3 tag of about this size, as a cover makes it. */
function tag(size: number, filling = 0xff): Buffer {
  const made = Buffer.alloc(10 + size, filling);
  // The size is written with seven bits in each byte.
  made.set([
    0x49,
    0x44,
    0x33,
    3,
    0,
    0,
    size >> 21,
    (size >> 14) & 0x7f,
    (size >> 7) & 0x7f,
    size & 0x7f,
  ]);
  return made;
}

describe("a part of an MP3", () => {
  it("is whole frames from that place", async () => {
    const part = (await cut(numbered(180), 60))!;
    expect([part[0], part[1]]).toEqual([0xff, 0xfb]);
    expect(part.length % FRAME_BYTES).toBe(0);
    expect(beginsAt(part)).toBeCloseTo(60, 1);
    expect(secondsOf(part)).toBeCloseTo(45, 1);
  });

  it("ends with the file", async () => {
    const part = (await cut(numbered(60), 30))!;
    expect(beginsAt(part)).toBeCloseTo(30, 1);
    expect(secondsOf(part)).toBeCloseTo(30, 1);
  });

  it("is in the right place when the bitrate changes", async () => {
    // A minute of 32 kbit/s, and then frames of 128 kbit/s with their numbers.
    const thin = Buffer.alloc(104 * Math.round(60 * FRAMES_A_SECOND));
    for (let at = 0; at < thin.length; at += 104) thin.set([0xff, 0xfb, 0x10, 0xc4], at);
    const part = (await cut(Buffer.concat([thin, numbered(120)]), 90))!;
    expect(beginsAt(part)).toBeCloseTo(30, 1);
    expect(secondsOf(part)).toBeCloseTo(45, 1);
  });

  it.each([
    ["the tag with the title and the cover", [tag(300_000)]],
    ["a second tag behind it", [tag(100), tag(300_000)]],
    ["much empty room", [tag(100), Buffer.alloc(700_000)]],
  ])("looks past %s", async (_, before) => {
    const part = (await cut(Buffer.concat([...before, numbered(120)]), 20))!;
    expect(beginsAt(part)).toBeCloseTo(20, 1);
    expect(secondsOf(part)).toBeCloseTo(45, 1);
  });

  it("goes on after bytes that are no sound, as players do", async () => {
    const [before, after] = [numbered(65), numbered(120)];
    const between = tag(3000, 0);
    const part = (await cut(Buffer.concat([before, between, after]), 60))!;
    expect(beginsAt(part)).toBeCloseTo(60, 1);
    expect(secondsOf(part)).toBeCloseTo(45 + between.length / FRAME_BYTES / FRAMES_A_SECOND, 1);
  });

  it("leaves out the frame that says how long the whole file is", async () => {
    const file = numbered(90);
    file.write("Info", 21);
    expect((await cut(file, 0))!.readUInt32BE(100)).toBe(1);
  });

  it("is nothing of a file that is no MP3, or past its end", async () => {
    expect(await cut(Buffer.alloc(5_000_000, 7), 0)).toBeNull();
    expect(await cut(Buffer.alloc(0), 0)).toBeNull();
    expect(await cut(tag(500), 0)).toBeNull();
    expect(await cut(Buffer.concat(Array<Buffer>(400_000).fill(tag(0))), 0)).toBeNull();
    expect(await cut(numbered(10), 60)).toBeNull();
  });
});

describe("how heavy an MP3 is", () => {
  const kbitsOf = async (bytes: Buffer) => {
    const file = path.join(folder, "weighed.mp3");
    await writeFile(file, bytes);
    return mp3Kbits(file);
  };

  it("is what its frames say, whatever else is in the file", async () => {
    expect(await kbitsOf(numbered(60))).toBeCloseTo(127.7, 1);
    expect(await kbitsOf(Buffer.concat([tag(2_000_000), numbered(60)]))).toBeCloseTo(127.7, 1);
  });

  it("is not known of a file that is no MP3", async () => {
    expect(await kbitsOf(Buffer.alloc(100_000, 7))).toBeNull();
  });
});
