import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/**
 * The files that may touch the tables of private pools (ADR-0012). A new one
 * here is a new way for unreleased music to get out: it starts from the rule in
 * private-pool-access.ts, and its tests ask as an outsider first.
 */
const READERS = [
  "src/server/db/schema/private-pool.ts",
  "src/server/repositories/private-pool-access.ts",
  "src/server/services/private-pool-data.ts",
  "src/server/services/private-pool-downloads.ts",
  "src/server/services/private-pool-sound.ts",
  "src/server/services/private-pool-tracks.ts",
  "src/server/services/private-pools.ts",
];

const TABLES =
  /\bprivatePool(?:Member|Invite|TakenOut|Track|Listen|Download|Like)?\b|\bprivate_pool/;

const sources = ["src", "worker", "scripts"].flatMap((folder) =>
  readdirSync(join(process.cwd(), folder), { recursive: true, encoding: "utf8" })
    .filter((path) => /\.(?:ts|tsx|mjs)$/.test(path) && !/\.test\.tsx?$/.test(path))
    .map((path) => `${folder}/${path}`),
);

it("keeps the tables of private pools out of every other file", () => {
  expect(sources.length).toBeGreaterThan(500);
  const touching = sources.filter((path) =>
    TABLES.test(readFileSync(join(process.cwd(), path), "utf8")),
  );
  expect(touching.sort()).toEqual(READERS);
});
