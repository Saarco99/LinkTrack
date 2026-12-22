import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testLicence } from "@tests/support/licence";

async function load(config: { APP_URL: string; LINKTRACK_LICENCE?: string }) {
  vi.resetModules();
  vi.doMock("@/lib/env", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/env")>()),
    env: () => config,
  }));
  return import("./licence");
}

// Like the builds the e2e suite makes, which accept the test key on localhost.
beforeEach(() => vi.stubEnv("LINKTRACK_TEST_BUILD", "1"));
afterEach(() => {
  vi.doUnmock("@/lib/env");
  vi.unstubAllEnvs();
});

describe("licence service", () => {
  it("makes a copy without a licence a personal copy with room for one account", async () => {
    const licence = await load({ APP_URL: "https://music.example.com" });
    expect(licence.isPersonalCopy()).toBe(true);
    expect(licence.accountCap()).toEqual({ max: 1, personal: true });
    expect(licence.licensedFeature("plans")).toBe(false);
  });

  it("licenses a localhost copy with the test key, without an account limit", async () => {
    const licence = await load({
      APP_URL: "http://localhost:3000",
      LINKTRACK_LICENCE: testLicence(),
    });
    expect(licence.isPersonalCopy()).toBe(false);
    expect(licence.accountCap()).toBeNull();
    expect(licence.licensedFeature("plans")).toBe(true);
  });

  it("honours the licence's account limit", async () => {
    const licence = await load({
      APP_URL: "http://localhost:3000",
      LINKTRACK_LICENCE: testLicence({ maxAccounts: 25 }),
    });
    expect(licence.accountCap()).toEqual({ max: 25, personal: false });
  });

  it("refuses a test-key licence on localhost in a normal build", async () => {
    vi.stubEnv("LINKTRACK_TEST_BUILD", "");
    const licence = await load({
      APP_URL: "http://localhost:3000",
      LINKTRACK_LICENCE: testLicence(),
    });
    expect(licence.licenceStanding()).toEqual({ mode: "personal", reason: "invalid" });
  });

  it("refuses a test-key licence on a public address", async () => {
    const licence = await load({
      APP_URL: "https://localhost.example.com",
      LINKTRACK_LICENCE: testLicence({ host: "localhost.example.com" }),
    });
    expect(licence.licenceStanding()).toEqual({ mode: "personal", reason: "invalid" });
  });

  it("falls back to personal once the licence ends, without a restart", async () => {
    const licence = await load({
      APP_URL: "http://localhost:3000",
      LINKTRACK_LICENCE: testLicence({ expiresAt: "2027-01-31" }),
    });
    expect(licence.isPersonalCopy(new Date("2027-01-31T23:00:00Z"))).toBe(false);
    expect(licence.licenceStanding(new Date("2027-02-01T00:00:00Z"))).toEqual({
      mode: "personal",
      reason: "expired",
    });
  });
});
