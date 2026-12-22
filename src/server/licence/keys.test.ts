import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptedPublicKeys, isTestBuild, PRODUCTION_PUBLIC_KEY, TEST_PUBLIC_KEY } from "./keys";

const raw = (keys: ReturnType<typeof acceptedPublicKeys>) =>
  keys.map((key) => key.export({ format: "jwk" }).x);

afterEach(() => vi.unstubAllEnvs());

describe("acceptedPublicKeys", () => {
  it("has a real production key, not a placeholder", () => {
    expect(PRODUCTION_PUBLIC_KEY).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(PRODUCTION_PUBLIC_KEY).not.toBe(TEST_PUBLIC_KEY);
  });

  it.each(["http://localhost:3000", "http://127.0.0.1:3100"])(
    "accepts the test key on %s in a build made for the tests",
    (appUrl) => {
      expect(raw(acceptedPublicKeys(appUrl, { testBuild: true }))).toEqual([
        PRODUCTION_PUBLIC_KEY,
        TEST_PUBLIC_KEY,
      ]);
    },
  );

  // A copy kept on http://localhost behind a proxy would otherwise unlock
  // everything with a licence anyone can sign.
  it.each(["http://localhost:3000", "http://127.0.0.1:3100"])(
    "accepts only the production key on %s in a normal build",
    (appUrl) => {
      expect(raw(acceptedPublicKeys(appUrl, { testBuild: false }))).toEqual([
        PRODUCTION_PUBLIC_KEY,
      ]);
    },
  );

  it.each(["https://linktrack.app", "https://localhost.example.com", "http://10.0.0.5"])(
    "accepts only the production key on %s, even in a build made for the tests",
    (appUrl) => {
      expect(raw(acceptedPublicKeys(appUrl, { testBuild: true }))).toEqual([PRODUCTION_PUBLIC_KEY]);
    },
  );

  it("treats a build as normal unless it was made with LINKTRACK_TEST_BUILD=1", () => {
    vi.stubEnv("LINKTRACK_TEST_BUILD", "");
    expect(isTestBuild()).toBe(false);
    expect(raw(acceptedPublicKeys("http://localhost:3000"))).toEqual([PRODUCTION_PUBLIC_KEY]);
    vi.stubEnv("LINKTRACK_TEST_BUILD", "true");
    expect(isTestBuild()).toBe(false);
    vi.stubEnv("LINKTRACK_TEST_BUILD", "1");
    expect(isTestBuild()).toBe(true);
  });
});
