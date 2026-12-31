import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noiseWav } from "@tests/marks/generated-sound";
import { wavLevels } from "@/server/domain/wav-levels";
import { ProgramError } from "./programs";
import { createStreamEncoder, findStreamEncoder, POOL_KBITS, STREAM_KBITS } from "./stream-encoder";
import { plainWav } from "./wav";

// Every test starts real programs, which is slow while the whole suite runs.
vi.setConfig({ testTimeout: 40_000 });

// A small script stands in for LAME; the real one is tested in tests/marks.
let dir: string;
let bin: string;

async function program(name: string, body: string) {
  const file = path.join(bin, name);
  await writeFile(
    file,
    `#!${process.execPath}\nconst fs = require("node:fs");\nconst args = process.argv.slice(2);\n${body}`,
  );
  await chmod(file, 0o755);
  return file;
}

/** A LAME that copies its input and writes down how it was started. */
const recordingLame = () =>
  program(
    "lame",
    `const [input, output] = args.slice(-2);
fs.writeFileSync(output, "mp3:" + fs.readFileSync(input, "utf8"));
fs.writeFileSync(output + ".seen", JSON.stringify({ args, env: process.env }));`,
  );

async function seen(output: string) {
  return JSON.parse(await readFile(`${output}.seen`, "utf8")) as {
    args: string[];
    env: Record<string, string>;
  };
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "linktrack-encoder-test-"));
  bin = path.join(dir, "bin");
  await mkdir(bin);
  for (const format of ["wav", "flac", "aiff"]) {
    await writeFile(path.join(dir, `in.${format}`), "SOUND");
  }
});

afterEach(() => rm(dir, { recursive: true, force: true }));

describe("stream encoder", () => {
  it("writes a constant 320 kbps MP3 of the file", async () => {
    const encoder = createStreamEncoder({ lame: await recordingLame() });
    const output = path.join(dir, "out.mp3");
    await encoder.encode({ input: path.join(dir, "in.wav"), format: "wav", output });
    expect(await readFile(output, "utf8")).toBe("mp3:SOUND");
    expect(STREAM_KBITS).toBe(320);
    expect((await seen(output)).args).toEqual([
      "--quiet",
      "-b",
      "320",
      "--noreplaygain",
      path.join(dir, "in.wav"),
      output,
    ]);
  });

  it.each([
    { sampleRate: 7999, channels: 2 },
    { sampleRate: 384_001, channels: 2 },
    { sampleRate: 44_100, channels: 33 },
  ])("makes no copy of $channels channels at $sampleRate Hz", async (named) => {
    const input = path.join(dir, "odd.wav");
    await writeFile(input, plainWav(Buffer.alloc(400), { ...named, bits: 16, float: false }));
    const encoder = createStreamEncoder({ lame: await recordingLame() });
    const output = path.join(dir, "out.mp3");
    await expect(encoder.encode({ input, format: "wav", output })).rejects.toMatchObject({
      reason: "failed",
    });
    await expect(readFile(output)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("sees the format LAME would use, also where the chunks do not add up", async () => {
    const normal = { sampleRate: 44_100, channels: 2, bits: 16, float: false } as const;
    const good = plainWav(Buffer.alloc(400), normal);
    const odd = plainWav(Buffer.alloc(400), { ...normal, sampleRate: 1 });
    // A length left open by a recorder, and a second format after the first.
    const open = Buffer.from(odd);
    open.writeUInt32LE(0xffff_ffff, 40);
    const twice = Buffer.concat([good.subarray(0, 36), odd.subarray(12)]);
    const encoder = createStreamEncoder({ lame: await recordingLame() });
    const input = path.join(dir, "odd.wav");
    const output = path.join(dir, "out.mp3");
    // LAME reads a length with the top bit set as negative and does not skip it.
    const junk = Buffer.from("JUNK\xff\xff\xff\xff", "latin1");
    const hidden = Buffer.concat([odd.subarray(0, 12), junk, odd.subarray(12)]);
    const hiddenLater = Buffer.concat([good.subarray(0, 36), junk, odd.subarray(12)]);
    for (const wav of [open, twice, hidden, hiddenLater]) {
      await writeFile(input, wav);
      await expect(encoder.encode({ input, format: "wav", output })).rejects.toMatchObject({
        reason: "failed",
      });
    }
    // The same open length on a normal recording still gets its copy.
    good.writeUInt32LE(0xffff_ffff, 40);
    await writeFile(input, good);
    await encoder.encode({ input, format: "wav", output });
    expect(await readFile(output, "utf8")).toContain("mp3:");
  });

  it("stops a copy that grows larger than the upload", async () => {
    const encoder = createStreamEncoder({
      lame: await program(
        "lame",
        `const output = args.at(-1);
// Ends by itself, so that a failing test leaves nothing running.
let left = 150;
const more = () =>
  left-- > 0 && fs.appendFile(output, Buffer.alloc(100_000), () => setTimeout(more, 20));
more();`,
      ),
    });
    const output = path.join(dir, "out.mp3");
    await expect(
      encoder.encode({ input: path.join(dir, "in.wav"), format: "wav", output }),
    ).rejects.toMatchObject({ reason: "failed" });
  });

  it.each(["wav", "flac", "aiff"] as const)(
    "keeps no copy far larger than the %s, however fast it was made",
    async (format) => {
      const input = path.join(dir, `in.${format}`);
      const encoder = createStreamEncoder({
        lame: await program(
          "lame",
          `if (args.at(-2) === "-") fs.readFileSync(0);
fs.writeFileSync(args.at(-1), Buffer.alloc(3_000_000));`,
        ),
        audiowmark: await unpacker(noiseWav(1)),
      });
      const output = path.join(dir, "out.mp3");
      await expect(encoder.encode({ input, format, output })).rejects.toMatchObject({
        reason: "failed",
      });
    },
  );

  it("keeps the copy of a voice recording, which can be a quarter larger", async () => {
    const input = path.join(dir, "voice.wav");
    await writeFile(input, Buffer.alloc(8_000_000));
    const encoder = createStreamEncoder({
      lame: await program(
        "lame",
        `fs.writeFileSync(args.at(-1), Buffer.alloc(10_000_000));
setTimeout(() => {}, 1_200);`,
      ),
    });
    const output = path.join(dir, "out.mp3");
    await expect(encoder.encode({ input, format: "wav", output })).resolves.toBeNull();
  });

  it("keeps the copy of a long quiet FLAC, which can be over twice as large", async () => {
    const input = path.join(dir, "quiet.flac");
    await writeFile(input, Buffer.alloc(2_000_000));
    const encoder = createStreamEncoder({
      lame: await program(
        "lame",
        `fs.readFileSync(0);
fs.writeFileSync(args.at(-1), Buffer.alloc(6_000_000));`,
      ),
      audiowmark: await unpacker(noiseWav(1)),
    });
    const output = path.join(dir, "out.mp3");
    await expect(encoder.encode({ input, format: "flac", output })).resolves.not.toBeNull();
  });

  it("leaves other kinds of WAV to LAME", async () => {
    const wav = plainWav(Buffer.alloc(400), {
      sampleRate: 44_100,
      channels: 2,
      bits: 16,
      float: false,
    });
    // A-law, which is not read to the sample here.
    wav.writeUInt16LE(6, 20);
    const input = path.join(dir, "alaw.wav");
    await writeFile(input, wav);
    const encoder = createStreamEncoder({ lame: await recordingLame() });
    const output = path.join(dir, "out.mp3");
    await encoder.encode({ input, format: "wav", output });
    expect(await readFile(output, "utf8")).toContain("mp3:");
  });

  it("starts LAME without the app's secrets in its environment", async () => {
    process.env.ENCRYPTION_KEY = "secret-for-test";
    try {
      const encoder = createStreamEncoder({ lame: await recordingLame() });
      const output = path.join(dir, "out.mp3");
      await encoder.encode({ input: path.join(dir, "in.wav"), format: "wav", output });
      expect((await seen(output)).env.ENCRYPTION_KEY).toBeUndefined();
    } finally {
      delete process.env.ENCRYPTION_KEY;
    }
  });

  it("fails when LAME fails, saying nothing about the file", async () => {
    const encoder = createStreamEncoder({ lame: await program("lame", "process.exit(1);") });
    const error = await encoder
      .encode({ input: path.join(dir, "in.wav"), format: "wav", output: path.join(dir, "out.mp3") })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProgramError);
    expect((error as ProgramError).reason).toBe("failed");
    expect((error as Error).message).not.toContain(dir);
  });

  it("stops LAME when it takes too long", async () => {
    const encoder = createStreamEncoder({
      lame: await program("lame", "setTimeout(() => {}, 60_000);"),
      timeoutMs: 200,
    });
    await expect(
      encoder.encode({
        input: path.join(dir, "in.wav"),
        format: "wav",
        output: path.join(dir, "out.mp3"),
      }),
    ).rejects.toMatchObject({ reason: "timeout" });
  });

  it("stops LAME when the worker shuts down", async () => {
    const encoder = createStreamEncoder({
      lame: await program("lame", "setTimeout(() => {}, 60_000);"),
    });
    const controller = new AbortController();
    const encoding = encoder.encode({
      input: path.join(dir, "in.wav"),
      format: "wav",
      output: path.join(dir, "out.mp3"),
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 100);
    await expect(encoding).rejects.toMatchObject({ reason: "stopped" });
  });

  /** An audiowmark that writes `sound` as the WAV it unpacked. */
  const unpacker = async (sound: Buffer, exitCode = 0) => {
    await writeFile(path.join(dir, "unpacked"), sound);
    return program(
      "audiowmark",
      `fs.writeFileSync(${JSON.stringify(path.join(dir, "unpacked.seen"))}, JSON.stringify(args));
fs.writeSync(1, fs.readFileSync(${JSON.stringify(path.join(dir, "unpacked"))}));
process.exit(${exitCode});`,
    );
  };
  /** A LAME that reads its standard input to the end. */
  const pipedLame = () =>
    program(
      "lame",
      `const [input, output] = args.slice(-2);
fs.writeFileSync(output, fs.readFileSync(input === "-" ? 0 : input));`,
    );

  it.each(["flac", "aiff"] as const)(
    "unpacks a %s straight into LAME and draws its waveform",
    async (format) => {
      const wav = noiseWav(1);
      const encoder = createStreamEncoder({
        lame: await pipedLame(),
        audiowmark: await unpacker(wav),
      });
      const [input, output] = [path.join(dir, `in.${format}`), path.join(dir, "out.mp3")];
      const waveform = await encoder.encode({ input, format, output });
      expect((await readFile(output)).equals(wav)).toBe(true);
      expect(JSON.parse(await readFile(path.join(dir, "unpacked.seen"), "utf8"))).toEqual([
        "add",
        "--quiet",
        "--strength",
        "0",
        "--test-no-limiter",
        input,
        "-",
        "0",
      ]);
      const read = (offset: number, length: number) =>
        Promise.resolve(new Uint8Array(wav.subarray(offset, offset + length)));
      expect(waveform).toEqual(await wavLevels(wav.length, read));
      expect(waveform?.durationMs).toBe(1000);
    },
  );

  it.each([
    ["the unpacking program fails", noiseWav(1), 1],
    ["half the sound is missing", noiseWav(1).subarray(0, 80_000), 0],
    ["nothing comes out", Buffer.alloc(0), 0],
  ])("fails when %s, instead of keeping half a track", async (_, sound, exitCode) => {
    const encoder = createStreamEncoder({
      lame: await pipedLame(),
      audiowmark: await unpacker(sound, exitCode),
    });
    await expect(
      encoder.encode({
        input: path.join(dir, "in.flac"),
        format: "flac",
        output: path.join(dir, "out.mp3"),
      }),
    ).rejects.toMatchObject({ reason: "failed" });
  });

  it("stops both programs when the worker shuts down", async () => {
    const pidFile = path.join(dir, "pid");
    const encoder = createStreamEncoder({
      lame: await pipedLame(),
      audiowmark: await program(
        "audiowmark",
        `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 1000);`,
      ),
    });
    const controller = new AbortController();
    const encoding = encoder.encode({
      input: path.join(dir, "in.flac"),
      format: "flac",
      output: path.join(dir, "out.mp3"),
      signal: controller.signal,
    });
    const pid = await vi.waitFor(async () => {
      const text = await readFile(pidFile, "utf8");
      expect(text).not.toBe("");
      return Number(text);
    }, 15_000);
    controller.abort();
    await expect(encoding).rejects.toMatchObject({ reason: "stopped" });
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 15_000);
  });

  it("does not wait for the unpacking program once LAME has failed", async () => {
    const pidFile = path.join(dir, "pid");
    const encoder = createStreamEncoder({
      lame: await program("lame", `setTimeout(() => process.exit(1), 1500);`),
      audiowmark: await program(
        "audiowmark",
        `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 1000);`,
      ),
    });
    await expect(
      encoder.encode({
        input: path.join(dir, "in.flac"),
        format: "flac",
        output: path.join(dir, "out.mp3"),
      }),
    ).rejects.toMatchObject({ reason: "failed" });
    const pid = Number(await readFile(pidFile, "utf8").catch(() => "0"));
    if (pid) await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 15_000);
  });

  it("packs an MP3 again at a lighter bitrate, by way of the unpacking program", async () => {
    await program(
      "lame",
      `fs.writeFileSync(args.at(-1), JSON.stringify(args) + fs.readFileSync(0).length);`,
    );
    const wav = noiseWav(1);
    await unpacker(wav);
    const encoder = (await findStreamEncoder(bin, POOL_KBITS))!;
    const output = path.join(dir, "out.mp3");
    const input = path.join(dir, "in.mp3");
    await writeFile(input, "SOUND");
    await encoder.encode({ input, format: "mp3", output });
    const args = ["--quiet", "-b", "128", "--noreplaygain", "-", output];
    expect(await readFile(output, "utf8")).toBe(JSON.stringify(args) + wav.length);
    // The copy for listening pages is never made of one.
    expect(encoder.formats).not.toContain("mp3");
  });

  it("makes copies of FLAC and AIFF only where audiowmark can unpack them", async () => {
    await recordingLame();
    expect((await findStreamEncoder(bin))?.formats).toEqual(["wav"]);
    await program("audiowmark", "");
    expect((await findStreamEncoder(bin))?.formats).toEqual(["wav", "flac", "aiff"]);
  });

  it("is there only when LAME is on the path", async () => {
    expect(await findStreamEncoder(bin)).toBeNull();
    await recordingLame();
    expect(await findStreamEncoder(`relative${path.delimiter}${bin}`)).not.toBeNull();
    expect(await findStreamEncoder(undefined)).toBeNull();
  });
});
