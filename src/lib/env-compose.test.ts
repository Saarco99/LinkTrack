import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { envSchema, parseEnv } from "./env";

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

// A service refuses to start when it gets one setting without another that it
// needs. The web app waits for `migrate`, so one refusal there stops the site.
describe("each service of the Docker stack starts with every feature on", () => {
  const compose = readFileSync("docker-compose.yml", "utf8");
  const settingsIn = (text: string) =>
    [...text.matchAll(/^ +([A-Z][A-Z0-9_]+):/gm)].map(([, name = ""]) => name);
  /** The indented lines below a heading, up to the next one at its level. */
  const below = (heading: RegExp) => {
    const [, indent = "", rest = ""] = compose.match(heading) ?? [];
    return rest.split(new RegExp(`\\n${indent}(?=[^\\s#])`))[0] ?? "";
  };
  const settingsOf = (service: string) => {
    const [, environment = ""] =
      below(new RegExp(`^( {2})${service}:([^]*)`, "m")).match(
        /^ {4}environment:([^]*?)(?=^ {4}\w|(?![^]))/m,
      ) ?? [];
    const shared = [...environment.matchAll(/\*([a-z-]+)/g)].flatMap(([, name]) =>
      settingsIn(below(new RegExp(`^()x-[a-z-]+: &${name}\n([^]*)`, "m"))),
    );
    return [...shared, ...settingsIn(environment)];
  };
  const everything: Record<string, string> = {
    DATABASE_URL: "postgres://linktrack:linktrack@postgres:5432/linktrack",
    APP_URL: "https://promo.example.com",
    AUTH_SECRET: "0123456789abcdef0123456789abcdef",
    ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
    SUPPORT_EMAIL: "support@example.com",
    POOL_MODE: "testers",
    POOL_TESTERS: "wren@example.com",
    ARTIST_PAGES: "open",
    SENT_TO_YOU: "open",
    PRIVATE_POOLS: "open",
    SYSTEM_SMTP_HOST: "smtp.example.com",
    SYSTEM_MAIL_FROM: "accounts@example.com",
    GOOGLE_CLIENT_ID: "client",
    GOOGLE_CLIENT_SECRET: "secret",
    GMAIL_CONNECT_ENABLED: "true",
    SOUNDCLOUD_CLIENT_ID: "client",
    SOUNDCLOUD_CLIENT_SECRET: "secret",
    PLANS_ENABLED: "true",
    POLAR_ACCESS_TOKEN: "polar-token-for-tests",
  };

  it.each(["migrate", "web", "worker"])("%s", (service) => {
    const names = settingsOf(service);
    expect(names).toContain("DATABASE_URL");
    const given = Object.entries(everything).filter(([name]) => names.includes(name));
    expect(() => parseEnv(Object.fromEntries(given))).not.toThrow();
  });
});
