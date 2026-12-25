import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFlacPacker, findFlacPacker } from "./flac-packer";
import { ProgramError } from "./programs";

// A small script stands in for flac; the real one is tested in tests/marks.
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "linktrack-packer-test-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function fakeFlac(body: string): Promise<string> {
  const file = path.join(dir, "flac");
  await writeFile(
    file,
    `#!${process.execPath}\nconst fs = require("node:fs");\nconst args = process.argv.slice(2);\n${body}`,
  );
  await chmod(file, 0o755);
  return file;
}

describe("flac packer", () => {
  it("keeps the file's other parts, and never the upload's age", async () => {
    const packer = createFlacPacker(
      await fakeFlac('fs.writeFileSync(args[args.indexOf("-o") + 1], JSON.stringify(args));'),
    );
    const [input, output] = [path.join(dir, "in"), path.join(dir, "out")];
    const seen = async () => JSON.parse(await readFile(output, "utf8")) as string[];
    await packer.pack({ input, output });
    expect(await seen()).toEqual(
      expect.arrayContaining(["--keep-foreign-metadata", "--no-preserve-modtime", "-5"]),
    );
    expect((await seen()).slice(-2)).toEqual(["--", input]);
    await packer.unpack({ input, output });
    expect(await seen()).toEqual(
      expect.arrayContaining(["--decode", "--keep-foreign-metadata", "--no-preserve-modtime"]),
    );
  });

  it("fails when the program refuses the file", async () => {
    const packer = createFlacPacker(await fakeFlac("process.exit(1);"));
    await expect(
      packer.pack({ input: path.join(dir, "in"), output: path.join(dir, "out") }),
    ).rejects.toThrow(ProgramError);
  });

  it("is not there without the program", async () => {
    expect(await findFlacPacker(dir)).toBeNull();
    await fakeFlac("");
    expect(await findFlacPacker(dir)).not.toBeNull();
  });
});
