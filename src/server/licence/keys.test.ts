import { describe, expect, it } from "vitest";
import { acceptedPublicKeys, PRODUCTION_PUBLIC_KEY, TEST_PUBLIC_KEY } from "./keys";

const raw = (keys: ReturnType<typeof acceptedPublicKeys>) =>
  keys.map((key) => key.export({ format: "jwk" }).x);

describe("acceptedPublicKeys", () => {
  it("has a real production key, not a placeholder", () => {
    expect(PRODUCTION_PUBLIC_KEY).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(PRODUCTION_PUBLIC_KEY).not.toBe(TEST_PUBLIC_KEY);
  });

  it.each(["http://localhost:3000", "http://127.0.0.1:3100"])(
    "accepts the test key on %s",
    (appUrl) => {
      expect(raw(acceptedPublicKeys(appUrl))).toEqual([PRODUCTION_PUBLIC_KEY, TEST_PUBLIC_KEY]);
    },
  );

  it.each(["https://linktrack.app", "https://localhost.example.com", "http://10.0.0.5"])(
    "accepts only the production key on %s",
    (appUrl) => {
      expect(raw(acceptedPublicKeys(appUrl))).toEqual([PRODUCTION_PUBLIC_KEY]);
    },
  );
});
