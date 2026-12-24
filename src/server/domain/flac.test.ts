import { describe, expect, it } from "vitest";
import { flacFrom } from "@tests/marks/generated-formats";
import { noiseWav, wavOf } from "@tests/marks/generated-sound";
import { flacIsWhole, readFlacInfo } from "./flac";

const reader = (file: Uint8Array) => (offset: number, length: number) =>
  Promise.resolve(file.subarray(offset, offset + length));
const info = (file: Uint8Array) => readFlacInfo(file.length, reader(file));
async function whole(file: Uint8Array): Promise<boolean> {
  const found = await info(file);
  if (!found.ok) throw new Error(found.problem);
  return flacIsWhole(file.length, reader(file), found.info);
}

/** The checksum of a block's start. */
function crc8(bytes: Uint8Array): number {
  let check = 0;
  for (const byte of bytes) {
    check ^= byte;
    for (let bit = 0; bit < 8; bit += 1) check = ((check << 1) ^ (check & 0x80 ? 0x07 : 0)) & 0xff;
  }
  return check;
}

const wav = noiseWav(1);
const flac = flacFrom(wav);

/** The bytes of the first block's content start at 8. */
const edited = (edit: (file: Buffer) => void) => {
  const file = Buffer.from(flac);
  edit(file);
  return file;
};

describe("readFlacInfo", () => {
  it.each([
    [16, 44_100],
    [16, 96_000],
    [24, 44_100],
    [24, 96_000],
  ] as const)("reads a %i-bit FLAC at %i Hz", async (bits, sampleRate) => {
    const file = flacFrom(noiseWav(1, { bits, sampleRate }));
    expect(await info(file)).toMatchObject({
      ok: true,
      info: { channels: 2, sampleRate, bits, frames: sampleRate },
    });
    expect(await whole(file)).toBe(true);
  });

  it("reads mono, and past pictures and tags in front of the sound", async () => {
    const mono = wavOf(Buffer.alloc(2 * 5000), { channels: 1, sampleRate: 48_000, bits: 16 });
    const file = flacFrom(mono, {
      blocks: [
        { type: 4, data: Buffer.alloc(7) },
        { type: 6, data: Buffer.alloc(90_001) },
      ],
    });
    expect(await info(file)).toMatchObject({ ok: true, info: { channels: 1, frames: 5000 } });
    expect(await whole(file)).toBe(true);
  });

  it.each([
    ["more than two channels", (file: Buffer) => (file[20] = (file[20] ?? 0) | 0x0e)],
    ["a depth of 32 bits", (file: Buffer) => ((file[20]! |= 1), (file[21]! |= 0xf0))],
    ["no sample rate", (file: Buffer) => file.fill(0, 18, 20) && (file[20]! &= 0x0f)],
  ])("refuses a file with %s", async (_, edit) => {
    expect(await info(edited(edit))).toEqual({ ok: false, problem: "unsupported" });
  });

  it.each([
    ["cut inside its fields", flac.subarray(0, 20)],
    ["with nothing after its fields", flac.subarray(0, 42)],
    ["that does not say how long it is", flacFrom(wav, { frames: 0 })],
    ["whose first block is no description", edited((file) => (file[4] = 0x84))],
    ["whose first block has another size", edited((file) => (file[7] = 35))],
    ["with a block past the end", edited((file) => ((file[4] = 0), file.fill(0xff, 43, 46)))],
    ["with blocks of an impossible size", edited((file) => file.fill(0, 8, 12))],
    ["whose sound does not start", edited((file) => (file[42] = 0))],
  ])("calls a file %s damaged", async (_, file) => {
    expect(await info(file)).toEqual({ ok: false, problem: "damaged" });
  });

  it("stops looking in a file made of nothing but empty blocks", async () => {
    const file = Buffer.concat([flac.subarray(0, 42), Buffer.alloc(400_000)]);
    file[4] = 0;
    let reads = 0;
    const result = await readFlacInfo(file.length, (offset, length) => {
      reads += 1;
      return Promise.resolve(file.subarray(offset, offset + length));
    });
    expect(result).toEqual({ ok: false, problem: "damaged" });
    expect(reads).toBeLessThan(1000);
  });
});

describe("flacIsWhole", () => {
  it("is false for a file cut short, wherever it was cut", async () => {
    for (const part of [0.1, 0.5, 0.9, 0.999]) {
      expect(await whole(flac.subarray(0, Math.floor(flac.length * part)))).toBe(false);
    }
    expect(await whole(flac.subarray(0, flac.length - 1))).toBe(false);
  });

  it("is false for a file that says it is longer than it is", async () => {
    expect(await whole(flacFrom(wav, { frames: 44_100 * 1000 }))).toBe(false);
  });

  it("is true with an old MP3 tag at the end", async () => {
    const tag = Buffer.alloc(128);
    tag.write("TAG");
    expect(await whole(Buffer.concat([flac, tag]))).toBe(true);
  });

  describe("in a file full of block starts", () => {
    // One block of 4096 samples, behind fields that allow the largest blocks,
    // so that the check reads as much of the end as it ever does.
    const one = flacFrom(
      wavOf(Buffer.alloc(4 * 4096), { channels: 2, sampleRate: 44_100, bits: 16 }),
    );
    one.writeUInt16BE(0xffff, 10);
    const [fields, block] = [one.subarray(0, 42), one.subarray(42)];
    // A start whose own checksum is right and that claims the last sample.
    const start = Buffer.from([0xff, 0xf8, 0xc9, 0x18, 0x00, 0x00]);
    start[5] = crc8(start.subarray(0, 5));
    const starts = Buffer.concat(Array.from({ length: 80_000 }, () => start));

    /** Every time the check looks at a byte counts, and too many end the test. */
    async function wholeWithin(file: Buffer, looksPerByte: number): Promise<boolean> {
      const found = await info(file);
      if (!found.ok) throw new Error(found.problem);
      let looks = 0;
      return flacIsWhole(
        file.length,
        (offset, length) => {
          const part = new Uint8Array(file.subarray(offset, offset + length));
          const most = part.length * looksPerByte;
          return Promise.resolve(
            new Proxy(part, {
              get(target, key) {
                if (typeof key === "string" && /^\d+$/.test(key) && (looks += 1) > most) {
                  throw new Error("the check looks at the same bytes again and again");
                }
                return Reflect.get(target, key, target) as unknown;
              },
            }),
          );
        },
        found.info,
      );
    }

    // With this many starts one checksum fits by chance, so only the work counts here.
    it.each([
      ["alone", Buffer.alloc(0)],
      ["with tags behind them", Buffer.from("TAG".repeat(20_000))],
    ])("does work that grows with its size only, %s", async (_, behind) => {
      const file = Buffer.concat([fields, starts, behind]);
      await expect(wholeWithin(file, 20)).resolves.toBeDefined();
    });

    it("still finds the one real block at the end", async () => {
      expect(await wholeWithin(Buffer.concat([fields, starts, block]), 20)).toBe(true);
      const tagged = Buffer.concat([fields, starts, block, Buffer.from("APETAGEX and more")]);
      expect(await wholeWithin(tagged, 20)).toBe(true);
    });
  });
});
