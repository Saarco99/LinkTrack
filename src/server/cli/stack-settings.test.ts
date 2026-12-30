import { describe, expect, it } from "vitest";
import { settingsProblems } from "./stack-settings";

const good = {
  DATABASE_URL: "postgres://linktrack:linktrack@postgres:5432/linktrack",
  APP_URL: "https://promo.example.com",
  AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
};
const stack = (web: Record<string, string | null> = {}, migrate = {}, worker = {}) => ({
  name: "linktrack",
  services: {
    postgres: { environment: { POSTGRES_USER: "linktrack" } },
    caddy: {},
    migrate: { environment: { ...good, ...migrate } },
    web: { environment: { ...good, ...web } },
    worker: { environment: { ...good, ...worker } },
  },
});

describe("settingsProblems", () => {
  it("finds nothing when every part accepts its settings", () => {
    // Docker writes a setting without a value as "" or null.
    expect(settingsProblems(stack({ SUPPORT_EMAIL: "", LAUNCH_VIDEO_PATH: null }))).toEqual([]);
  });

  it("names the setting, the rule and the part that would refuse it", () => {
    expect(
      settingsProblems(stack({}, { POOL_MODE: "testers", SUPPORT_EMAIL: "a@example.com" })),
    ).toEqual(["SYSTEM_SMTP_HOST: is required when POOL_MODE is not off (migrate)"]);
  });

  it("says a problem of several parts once", () => {
    const wrong = { SUPPORT_EMAIL: "support at example.com" };
    expect(settingsProblems(stack(wrong, wrong, wrong))).toEqual([
      "SUPPORT_EMAIL: must be an email address (migrate, web, worker)",
    ]);
  });

  it("counts a dollar sign once, although Docker writes it twice", () => {
    const secret = `${"a".repeat(30)}$$`;
    expect(settingsProblems(stack({ AUTH_SECRET: secret }))).toHaveLength(1);
    expect(settingsProblems(stack({ AUTH_SECRET: `${secret}b` }))).toEqual([]);
  });

  it("never repeats a value, which may be a secret", () => {
    const problems = settingsProblems(stack({ AUTH_SECRET: "too-short", ENCRYPTION_KEY: "k3y" }));
    expect(problems).toHaveLength(2);
    expect(problems.join("\n")).not.toMatch(/too-short|k3y/);
  });

  it("does not call a stack fine when a part is missing or the text is something else", () => {
    const { migrate, web } = stack().services;
    expect(settingsProblems({ services: { migrate, web } })).toEqual([
      "the Docker stack has no worker",
    ]);
    expect(settingsProblems("nothing")).toEqual(["the Docker stack could not be read"]);
  });
});
