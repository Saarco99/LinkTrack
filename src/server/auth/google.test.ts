import { describe, expect, it } from "vitest";
import { googleProvider, refusesProviderSession } from "./google";

describe("googleProvider", () => {
  it("is off unless both Google values are set", () => {
    expect(googleProvider({ GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined })).toBe(
      null,
    );
    expect(googleProvider({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: undefined })).toBe(null);
  });

  it("asks Google to show its account chooser", () => {
    expect(googleProvider({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })).toEqual({
      clientId: "id",
      clientSecret: "secret",
      prompt: "select_account",
    });
  });
});

describe("refusesProviderSession", () => {
  it("refuses a Google session for an account with two-factor sign-in", () => {
    expect(refusesProviderSession({ path: "/callback/google", twoFactorEnabled: true })).toBe(true);
  });

  it("lets other sign-ins and accounts without two-factor through", () => {
    expect(refusesProviderSession({ path: "/callback/google", twoFactorEnabled: false })).toBe(
      false,
    );
    expect(refusesProviderSession({ path: "/sign-in/email", twoFactorEnabled: true })).toBe(false);
    expect(refusesProviderSession({ path: undefined, twoFactorEnabled: true })).toBe(false);
  });
});
