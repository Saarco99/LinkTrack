import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProgramError } from "./programs";
import { createStreamEncoder, findStreamEncoder, STREAM_KBITS } from "./stream-encoder";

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
  await writeFile(path.join(dir, "in.wav"), "SOUND");
});

afterEach(() => rm(dir, { recursive: true, force: true }));

describe("stream encoder", () => {
  it("writes a constant 320 kbps MP3 of the file", async () => {
    const encoder = createStreamEncoder({ lame: await recordingLame() });
    const output = path.join(dir, "out.mp3");
    await encoder.encode({ input: path.join(dir, "in.wav"), output });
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

  it("starts LAME without the app's secrets in its environment", async () => {
    process.env.ENCRYPTION_KEY = "secret-for-test";
    try {
      const encoder = createStreamEncoder({ lame: await recordingLame() });
      const output = path.join(dir, "out.mp3");
      await encoder.encode({ input: path.join(dir, "in.wav"), output });
      expect((await seen(output)).env.ENCRYPTION_KEY).toBeUndefined();
    } finally {
      delete process.env.ENCRYPTION_KEY;
    }
  });

  it("fails when LAME fails, saying nothing about the file", async () => {
    const encoder = createStreamEncoder({ lame: await program("lame", "process.exit(1);") });
    const error = await encoder
      .encode({ input: path.join(dir, "in.wav"), output: path.join(dir, "out.mp3") })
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
      encoder.encode({ input: path.join(dir, "in.wav"), output: path.join(dir, "out.mp3") }),
    ).rejects.toMatchObject({ reason: "timeout" });
  });

  it("stops LAME when the worker shuts down", async () => {
    const encoder = createStreamEncoder({
      lame: await program("lame", "setTimeout(() => {}, 60_000);"),
    });
    const controller = new AbortController();
    const encoding = encoder.encode({
      input: path.join(dir, "in.wav"),
      output: path.join(dir, "out.mp3"),
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 100);
    await expect(encoding).rejects.toMatchObject({ reason: "stopped" });
  });

  it("is there only when LAME is on the path", async () => {
    expect(await findStreamEncoder(bin)).toBeNull();
    await recordingLame();
    expect(await findStreamEncoder(`relative${path.delimiter}${bin}`)).not.toBeNull();
    expect(await findStreamEncoder(undefined)).toBeNull();
  });
});
