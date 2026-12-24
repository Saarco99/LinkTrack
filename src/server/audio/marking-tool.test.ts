import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMarkingTool,
  findMarkingPrograms,
  MARK_STRENGTH,
  MarkingError,
} from "./marking-tool";

// Every test starts real programs, which is slow while the whole suite runs.
vi.setConfig({ testTimeout: 40_000 });

const KEY = "0b0fa6bff50d4a1ea784bc557aeb8efb";
const MARK = "0123456789abcdef0011223344556677";

// Small scripts stand in for audiowmark and LAME: they record how they were
// started. The real programs are tested in marking-tool.marks.test.ts.
let dir: string;
let bin: string;
let scratch: string;

async function program(name: string, body: string) {
  const file = path.join(bin, name);
  await writeFile(file, `#!${process.execPath}\n${body}`);
  await chmod(file, 0o755);
  return file;
}

const START = `
const fs = require("node:fs");
const args = process.argv.slice(2);
`;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "linktrack-tool-test-"));
  bin = path.join(dir, "bin");
  scratch = path.join(dir, "scratch");
  await mkdir(bin);
  await mkdir(scratch);
  await writeFile(path.join(dir, "in.wav"), "SOUND");
});

afterEach(() => rm(dir, { recursive: true, force: true }));

/** An audiowmark that writes what it saw next to its output. */
const recordingAudiowmark = () =>
  program(
    "audiowmark",
    `${START}
const key = args[args.indexOf("--key") + 1];
const seen = { args, env: process.env, key: fs.readFileSync(key, "utf8"), mode: fs.statSync(key).mode & 0o777 };
fs.writeFileSync(${JSON.stringify(path.join(dir, "seen.json"))}, JSON.stringify(seen));
if (args.includes("add")) {
  const [input, output] = args.slice(-3);
  const sound = fs.readFileSync(input, "utf8") + "+marked";
  if (output === "-") process.stdout.write(sound); else fs.writeFileSync(output, sound);
} else {
  fs.writeFileSync(args[args.indexOf("--json") + 1], JSON.stringify({ matches: [{ bits: ${JSON.stringify(MARK)} }] }));
}
`,
  );

const copyingLame = () =>
  program(
    "lame",
    `${START}
const chunks = [];
process.stdin.on("data", (chunk) => chunks.push(chunk));
process.stdin.on("end", () => fs.writeFileSync(args.at(-1), "mp3:" + Buffer.concat(chunks)));
`,
  );

async function seen() {
  return JSON.parse(await readFile(path.join(dir, "seen.json"), "utf8")) as {
    args: string[];
    env: Record<string, string>;
    key: string;
    mode: number;
  };
}

async function tool(options: { timeoutMs?: number } = {}) {
  return createMarkingTool({
    audiowmark: path.join(bin, "audiowmark"),
    lame: path.join(bin, "lame"),
    scratchDir: scratch,
    ...options,
  });
}

const job = (format: "wav" | "mp3") => ({
  input: path.join(dir, "in.wav"),
  output: path.join(dir, `out.${format}`),
  format,
  key: KEY,
  mark: MARK,
});

describe("add", () => {
  it("writes a WAV and hands the key over in a private file that is gone afterwards", async () => {
    await recordingAudiowmark();
    await (await tool()).add(job("wav"));
    expect(await readFile(path.join(dir, "out.wav"), "utf8")).toBe("SOUND+marked");
    const call = await seen();
    expect(call.key).toContain(`key ${KEY}`);
    expect(call.mode).toBe(0o600);
    expect(call.args.join(" ")).not.toContain(KEY);
    expect(await readdir(scratch)).toEqual([]);
  });

  it("hides the mark at the chosen strength, without turning the whole track down", async () => {
    await recordingAudiowmark();
    await (await tool()).add(job("wav"));
    const { args } = await seen();
    expect(args[args.indexOf("--strength") + 1]).toBe(String(MARK_STRENGTH));
    expect(args).toContain("--test-no-limiter");
    // Options before the files: audiowmark reads the last three as input, output, mark.
    expect(args.slice(-3)).toEqual([path.join(dir, "in.wav"), path.join(dir, "out.wav"), MARK]);
  });

  it("starts the program without the app's secrets in its environment", async () => {
    await recordingAudiowmark();
    process.env.MARKING_TEST_SECRET = "do-not-pass-on";
    try {
      await (await tool()).add(job("wav"));
    } finally {
      delete process.env.MARKING_TEST_SECRET;
    }
    expect((await seen()).env).not.toHaveProperty("MARKING_TEST_SECRET");
  });

  it("pipes the marked sound through LAME for an MP3", async () => {
    await recordingAudiowmark();
    await copyingLame();
    await (await tool()).add(job("mp3"));
    expect(await readFile(path.join(dir, "out.mp3"), "utf8")).toBe("mp3:SOUND+marked");
  });

  it("fails when either program fails, and still removes the key", async () => {
    await program("audiowmark", 'process.stdout.write("half"); process.exitCode = 1;');
    await copyingLame();
    await expect((await tool()).add(job("wav"))).rejects.toMatchObject({ reason: "failed" });
    await expect((await tool()).add(job("mp3"))).rejects.toMatchObject({ reason: "failed" });

    await recordingAudiowmark();
    await program("lame", "process.exitCode = 1;");
    await expect((await tool()).add(job("mp3"))).rejects.toMatchObject({ reason: "failed" });
    expect(await readdir(scratch)).toEqual([]);
  });

  it("stops a program that takes too long", async () => {
    await program("audiowmark", "setInterval(() => {}, 1000);");
    const started = Date.now();
    await expect((await tool({ timeoutMs: 300 })).add(job("wav"))).rejects.toMatchObject({
      reason: "timeout",
    });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await readdir(scratch)).toEqual([]);
  });

  it("says nothing about the file, key or mark in its errors", async () => {
    await program("audiowmark", "process.exitCode = 1;");
    const error: unknown = await (await tool()).add(job("wav")).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MarkingError);
    const text = JSON.stringify({ ...(error as MarkingError), message: String(error) });
    for (const secret of [KEY, MARK, dir]) expect(text).not.toContain(secret);
  });
});

describe("find", () => {
  it("returns the patterns, and asks for speed detection only when told to", async () => {
    await recordingAudiowmark();
    const search = { input: path.join(dir, "in.wav"), key: KEY };
    expect(await (await tool()).find({ ...search, detectSpeed: false })).toEqual([MARK]);
    expect((await seen()).args).not.toContain("--detect-speed");
    await (await tool()).find({ ...search, detectSpeed: true });
    expect((await seen()).args).toContain("--detect-speed");
    expect(await readdir(scratch)).toEqual([]);
  });

  it("fails on an answer it cannot read, instead of saying there is no mark", async () => {
    await program("audiowmark", "process.exitCode = 0;");
    await expect(
      (await tool()).find({ input: path.join(dir, "in.wav"), key: KEY, detectSpeed: false }),
    ).rejects.toMatchObject({ reason: "failed" });
  });
});

describe("a short mark", () => {
  const clip = () => path.join(dir, "in.wav");

  it("is hidden as loud as a long one, in the program's short form", async () => {
    await recordingAudiowmark();
    const output = path.join(dir, "out.wav");
    await (await tool()).addShort({ input: clip(), output, key: KEY, mark: "4c1d9" });
    const { args, key } = await seen();
    expect(args[args.indexOf("--short") + 1]).toBe("20");
    expect(args[args.indexOf("--strength") + 1]).toBe(String(MARK_STRENGTH));
    expect(args).toContain("--test-no-limiter");
    expect(args.slice(-3)).toEqual([clip(), output, "4c1d9"]);
    expect(key).toContain(`key ${KEY}`);
    expect(await readdir(scratch)).toEqual([]);
  });

  it("is read with the same form, and a long pattern is none", async () => {
    await recordingAudiowmark();
    expect(await (await tool()).findShort({ input: clip(), key: KEY })).toEqual([]);
    expect((await seen()).args).toContain("--short");
    await program(
      "audiowmark",
      `${START}
fs.writeFileSync(args[args.indexOf("--json") + 1], JSON.stringify({ matches: [{ bits: "4c1d9" }] }));`,
    );
    expect(await (await tool()).findShort({ input: clip(), key: KEY })).toEqual(["4c1d9"]);
  });
});

describe("decode", () => {
  const heard = async (from: AsyncIterable<Buffer>) => {
    const chunks: Buffer[] = [];
    for await (const chunk of from) chunks.push(chunk);
    return Buffer.concat(chunks).toString();
  };

  it("gives the sound as it comes, and fails at the end when the program did", async () => {
    await program("audiowmark", 'process.stdout.write("SOUND");');
    expect(await heard((await tool()).decode("in.flac"))).toBe("SOUND");
    await program("audiowmark", 'process.stdout.write("SOU"); process.exitCode = 1;');
    await expect(heard((await tool()).decode("in.flac"))).rejects.toMatchObject({
      reason: "failed",
    });
  });

  it("stops the program when nobody reads on, and when it takes too long", async () => {
    await program("audiowmark", 'setInterval(() => process.stdout.write("SOUND"), 5);');
    for await (const chunk of (await tool()).decode("in.flac")) {
      expect(chunk.toString()).toContain("SOUND");
      break;
    }
    await expect(heard((await tool({ timeoutMs: 300 })).decode("in.flac"))).rejects.toMatchObject({
      reason: "timeout",
    });
  });
});

describe("encodeMp3", () => {
  const output = () => path.join(dir, "out.mp3");
  async function* sound(...parts: (string | Error)[]) {
    for (const part of parts) {
      await Promise.resolve();
      if (part instanceof Error) throw part;
      yield Buffer.from(part);
    }
  }

  it("encodes sound as it is made", async () => {
    await copyingLame();
    const input = sound("SOUND", "+marked");
    await (await tool()).encodeMp3({ input, output: output(), kbits: 320 });
    expect(await readFile(output(), "utf8")).toBe("mp3:SOUND+marked");
  });

  it("fails when the sound breaks off, instead of keeping half of it", async () => {
    await copyingLame();
    for (const error of [new MarkingError("timeout"), new Error("disk")]) {
      const input = sound("SOUND", error);
      const run = (await tool()).encodeMp3({ input, output: output(), kbits: 320 });
      await expect(run).rejects.toBe(error);
    }
  });
});

describe("findMarkingPrograms", () => {
  it("needs both programs on the path", async () => {
    expect(await findMarkingPrograms(bin)).toBeNull();
    await recordingAudiowmark();
    expect(await findMarkingPrograms(bin)).toBeNull();
    await copyingLame();
    expect(await findMarkingPrograms(`/nonexistent:${bin}`)).toEqual({
      audiowmark: path.join(bin, "audiowmark"),
      lame: path.join(bin, "lame"),
    });
    expect(await findMarkingPrograms(undefined)).toBeNull();
  });

  it("ignores a file that cannot be run", async () => {
    await writeFile(path.join(bin, "audiowmark"), "");
    await writeFile(path.join(bin, "lame"), "");
    expect((await stat(path.join(bin, "lame"))).mode & 0o111).toBe(0);
    expect(await findMarkingPrograms(bin)).toBeNull();
  });
});
