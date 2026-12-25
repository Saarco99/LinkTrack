import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import type { FlacPacker } from "@/server/audio/flac-packer";

/** A stand-in for flac that really packs, with gzip: what goes in comes back out. */
export function createFakePacker(): FlacPacker & { packed: string[]; unpacked: string[] } {
  const seen = { packed: [] as string[], unpacked: [] as string[] };
  return {
    ...seen,
    async pack({ input, output }) {
      seen.packed.push(input);
      await writeFile(output, gzipSync(await readFile(input)));
    },
    async unpack({ input, output }) {
      seen.unpacked.push(input);
      await writeFile(output, gunzipSync(await readFile(input)));
    },
  };
}
