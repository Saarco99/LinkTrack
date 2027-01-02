import { describe, expect, it } from "vitest";
import { EnvError, parseEnv } from "@/lib/env";

const valid = {
  DATABASE_URL: "postgres://linktrack:linktrack@localhost:5432/linktrack",
  APP_URL: "http://localhost:3000",
  AUTH_SECRET: "a".repeat(32),
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};

function issuesOf(source: Record<string, string | undefined>): string[] {
  try {
    parseEnv(source);
  } catch (error) {
    if (error instanceof EnvError) return error.issues;
    throw error;
  }
  throw new Error("expected parseEnv to throw");
}

describe("parseEnv", () => {
  it("accepts the required variables and applies defaults", () => {
    const env = parseEnv(valid);
    expect(env.ALLOW_SIGNUP).toBe(false);
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.NODE_ENV).toBe("development");
  });

  it("names every missing required variable", () => {
    expect(issuesOf({})).toEqual([
      "DATABASE_URL: is required",
      "APP_URL: is required",
      "AUTH_SECRET: is required",
      "ENCRYPTION_KEY: is required",
    ]);
  });

  it("takes the launch video only as an absolute path", () => {
    expect(parseEnv(valid).LAUNCH_VIDEO_PATH).toBeUndefined();
    expect(parseEnv({ ...valid, LAUNCH_VIDEO_PATH: "/srv/launch.mp4" }).LAUNCH_VIDEO_PATH).toBe(
      "/srv/launch.mp4",
    );
    expect(issuesOf({ ...valid, LAUNCH_VIDEO_PATH: "launch.mp4" })).toEqual([
      "LAUNCH_VIDEO_PATH: must be an absolute path",
    ]);
  });

  it("treats empty strings as missing", () => {
    expect(issuesOf({ ...valid, APP_URL: "" })).toEqual(["APP_URL: is required"]);
  });

  it("parses ALLOW_SIGNUP as a boolean flag", () => {
    expect(parseEnv({ ...valid, ALLOW_SIGNUP: "true" }).ALLOW_SIGNUP).toBe(true);
    expect(issuesOf({ ...valid, ALLOW_SIGNUP: "yes" })[0]).toMatch(/^ALLOW_SIGNUP:/);
  });

  it("keeps plans off unless PLANS_ENABLED is true", () => {
    expect(parseEnv(valid).PLANS_ENABLED).toBe(false);
    expect(parseEnv({ ...valid, PLANS_ENABLED: "true" }).PLANS_ENABLED).toBe(true);
    expect(issuesOf({ ...valid, PLANS_ENABLED: "on" })[0]).toMatch(/^PLANS_ENABLED:/);
  });

  it("rejects an encryption key that is not 32 bytes", () => {
    const issues = issuesOf({ ...valid, ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") });
    expect(issues).toEqual([expect.stringMatching(/^ENCRYPTION_KEY: must decode to exactly 32/)]);
  });

  it("parses previous encryption keys as a comma-separated list", () => {
    const first = Buffer.alloc(32, 1).toString("base64");
    const second = Buffer.alloc(32, 2).toString("base64");
    expect(parseEnv(valid).ENCRYPTION_KEY_PREVIOUS).toEqual([]);
    expect(
      parseEnv({ ...valid, ENCRYPTION_KEY_PREVIOUS: ` ${first} , ${second},` })
        .ENCRYPTION_KEY_PREVIOUS,
    ).toEqual([first, second]);
  });

  it("rejects a previous encryption key that is not 32 bytes, without its value", () => {
    const short = Buffer.alloc(16, 9).toString("base64");
    const issues = issuesOf({ ...valid, ENCRYPTION_KEY_PREVIOUS: short });
    expect(issues).toEqual([
      expect.stringMatching(/^ENCRYPTION_KEY_PREVIOUS\.0: must decode to exactly 32/),
    ]);
    expect(issues.join()).not.toContain(short);
  });

  it("rejects non-postgres database URLs and short secrets", () => {
    const issues = issuesOf({
      ...valid,
      DATABASE_URL: "mysql://localhost/db",
      AUTH_SECRET: "short",
    });
    expect(issues).toEqual([
      "DATABASE_URL: must be a postgres:// URL",
      "AUTH_SECRET: must be at least 32 characters",
    ]);
  });

  it("leaves the instance mailer off by default", () => {
    const env = parseEnv(valid);
    expect(env.SYSTEM_SMTP_HOST).toBeUndefined();
    expect(env.SYSTEM_SMTP_PORT).toBe(587);
    expect(env.SYSTEM_SMTP_SECURITY).toBe("starttls");
    expect(env.SYSTEM_MAIL_FROM_NAME).toBe("LinkTrack");
  });

  it("opens the pool only with a mailer and an address to write to", () => {
    const testers = { ...valid, POOL_MODE: "testers", POOL_TESTERS: "wren@example.com" };
    expect(() => parseEnv(testers)).toThrow("SYSTEM_SMTP_HOST: is required when POOL_MODE");
    const mailer = { SYSTEM_SMTP_HOST: "smtp.example.com", SYSTEM_MAIL_FROM: "app@example.com" };
    expect(() => parseEnv({ ...testers, ...mailer })).toThrow("SUPPORT_EMAIL: is required when");
    const support = { SUPPORT_EMAIL: "support@example.com" };
    expect(parseEnv({ ...testers, ...mailer, ...support }).POOL_MODE).toBe("testers");
  });

  it("has artist pages for testers until they are opened, and needs nothing else for them", () => {
    expect(parseEnv(valid).ARTIST_PAGES).toBe("testers");
    expect(parseEnv({ ...valid, ARTIST_PAGES: "" }).ARTIST_PAGES).toBe("testers");
    // Its name from before there was a list.
    expect(parseEnv({ ...valid, ARTIST_PAGES: "admins" }).ARTIST_PAGES).toBe("testers");
    expect(parseEnv({ ...valid, ARTIST_PAGES: "off" }).ARTIST_PAGES).toBe("off");
    expect(parseEnv({ ...valid, ARTIST_PAGES: "open" }).ARTIST_PAGES).toBe("open");
    expect(() => parseEnv({ ...valid, ARTIST_PAGES: "true" })).toThrow("ARTIST_PAGES");
  });

  it('has "Sent to you" for testers until it is opened', () => {
    expect(parseEnv(valid).SENT_TO_YOU).toBe("testers");
    expect(parseEnv({ ...valid, SENT_TO_YOU: "" }).SENT_TO_YOU).toBe("testers");
    expect(parseEnv({ ...valid, SENT_TO_YOU: "off" }).SENT_TO_YOU).toBe("off");
    expect(parseEnv({ ...valid, SENT_TO_YOU: "open" }).SENT_TO_YOU).toBe("open");
    expect(() => parseEnv({ ...valid, SENT_TO_YOU: "on" })).toThrow("SENT_TO_YOU");
  });

  it("has private pools for testers until they are opened", () => {
    expect(parseEnv(valid).PRIVATE_POOLS).toBe("testers");
    expect(parseEnv({ ...valid, PRIVATE_POOLS: "" }).PRIVATE_POOLS).toBe("testers");
    expect(parseEnv({ ...valid, PRIVATE_POOLS: "off" }).PRIVATE_POOLS).toBe("off");
    expect(parseEnv({ ...valid, PRIVATE_POOLS: "open" }).PRIVATE_POOLS).toBe("open");
    expect(() => parseEnv({ ...valid, PRIVATE_POOLS: "on" })).toThrow("PRIVATE_POOLS");
  });

  it("parses the instance mailer and needs a From address with a host", () => {
    const env = parseEnv({
      ...valid,
      SYSTEM_SMTP_HOST: "smtp.example.com",
      SYSTEM_SMTP_PORT: "465",
      SYSTEM_SMTP_SECURITY: "tls",
      SYSTEM_MAIL_FROM: "accounts@example.com",
    });
    expect(env.SYSTEM_SMTP_PORT).toBe(465);
    expect(env.SYSTEM_SMTP_SECURITY).toBe("tls");
    expect(issuesOf({ ...valid, SYSTEM_SMTP_HOST: "smtp.example.com" })).toEqual([
      "SYSTEM_MAIL_FROM: is required when SYSTEM_SMTP_HOST is set",
    ]);
  });

  it("leaves Google sign-in off by default and needs both Google values", () => {
    expect(parseEnv(valid).GOOGLE_CLIENT_ID).toBeUndefined();
    const env = parseEnv({
      ...valid,
      GOOGLE_CLIENT_ID: "client.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "client-secret",
    });
    expect(env.GOOGLE_CLIENT_ID).toBe("client.apps.googleusercontent.com");
    expect(issuesOf({ ...valid, GOOGLE_CLIENT_ID: "client.apps.googleusercontent.com" })).toEqual([
      "GOOGLE_CLIENT_SECRET: is required when the other GOOGLE_CLIENT_ variable is set",
    ]);
    expect(issuesOf({ ...valid, GOOGLE_CLIENT_SECRET: "client-secret" })).toEqual([
      "GOOGLE_CLIENT_ID: is required when the other GOOGLE_CLIENT_ variable is set",
    ]);
  });

  it("leaves Connect Gmail off by default and accepts a fake Google only on this machine", () => {
    expect(parseEnv(valid).GMAIL_CONNECT_ENABLED).toBe(false);
    expect(parseEnv({ ...valid, GMAIL_CONNECT_ENABLED: "true" }).GMAIL_CONNECT_ENABLED).toBe(true);
    expect(
      parseEnv({ ...valid, GMAIL_CONNECT_FAKE_GOOGLE_URL: "http://localhost:3302" })
        .GMAIL_CONNECT_FAKE_GOOGLE_URL,
    ).toBe("http://localhost:3302");
    expect(
      issuesOf({ ...valid, GMAIL_CONNECT_FAKE_GOOGLE_URL: "https://google.example.com" }),
    ).toEqual(["GMAIL_CONNECT_FAKE_GOOGLE_URL: must be a http://localhost URL"]);
  });

  it("leaves Connect SoundCloud off without both values and a fake only on this machine", () => {
    expect(parseEnv(valid).SOUNDCLOUD_CLIENT_ID).toBeUndefined();
    expect(
      parseEnv({ ...valid, SOUNDCLOUD_CLIENT_ID: "sc-id", SOUNDCLOUD_CLIENT_SECRET: "sc-secret" })
        .SOUNDCLOUD_CLIENT_SECRET,
    ).toBe("sc-secret");
    expect(issuesOf({ ...valid, SOUNDCLOUD_CLIENT_ID: "sc-id" })).toEqual([
      "SOUNDCLOUD_CLIENT_SECRET: is required when the other SOUNDCLOUD_CLIENT_ variable is set",
    ]);
    expect(issuesOf({ ...valid, SOUNDCLOUD_FAKE_URL: "https://api.soundcloud.com" })).toEqual([
      "SOUNDCLOUD_FAKE_URL: must be a http://localhost URL",
    ]);
  });

  it("rejects a mailer host with a scheme and a From name on two lines", () => {
    const issues = issuesOf({
      ...valid,
      SYSTEM_SMTP_HOST: "smtp://mail.example.com",
      SYSTEM_MAIL_FROM: "accounts@example.com",
      SYSTEM_MAIL_FROM_NAME: "LinkTrack\nBcc: someone@example.com",
    });
    expect(issues).toEqual([
      "SYSTEM_SMTP_HOST: must be a host name, without a scheme or port",
      "SYSTEM_MAIL_FROM_NAME: must be one line",
    ]);
  });

  it("never includes values in error messages", () => {
    const secret = "do-not-print-this-secret";
    const error = (() => {
      try {
        parseEnv({ ...valid, AUTH_SECRET: secret, DATABASE_URL: `mysql://${secret}` });
      } catch (caught) {
        return caught as Error;
      }
    })();
    expect(error?.message).not.toContain(secret);
  });
});
