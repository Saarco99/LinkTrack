import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { envSchema } from "./env";

// The Docker stack lists each setting by name, so a setting missing there
// never reaches the containers even when it is in .env. Without
// LINKTRACK_LICENCE, for instance, the hosted site would turn into a personal
// copy after an update.
const NOT_FOR_DOCKER = new Set(["NODE_ENV"]);
const isTestOnly = (name: string) => name.includes("_FAKE_");

describe("the Docker stack passes on every setting", () => {
  const compose = ["docker-compose.yml", "deploy/docker-compose.server.yml"]
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");

  it.each(
    Object.keys(envSchema.shape).filter((name) => !NOT_FOR_DOCKER.has(name) && !isTestOnly(name)),
  )("%s", (name) => {
    expect(compose).toMatch(new RegExp(`^\\s+${name}:`, "m"));
  });
});
