import { describe, expect, it } from "vitest";
import { authErrorKey } from "@/lib/auth-errors";
import en from "@/i18n/messages/en.json";

describe("authErrorKey", () => {
  it("maps rate limiting by status, whatever the code", () => {
    expect(authErrorKey({ status: 429, code: "INVALID_CODE" })).toBe("rateLimited");
  });

  it.each([
    ["SIGNUP_CLOSED", "signupClosed"],
    ["INVALID_EMAIL_OR_PASSWORD", "invalidCredentials"],
    ["USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", "accountExists"],
    ["PASSWORD_TOO_SHORT", "passwordLength"],
    ["INVALID_BACKUP_CODE", "invalidCode"],
    ["ACCOUNT_TEMPORARILY_LOCKED", "locked"],
    ["INVALID_TWO_FACTOR_COOKIE", "sessionExpired"],
    ["EMAIL_NOT_VERIFIED", "emailNotVerified"],
    ["INVALID_TOKEN", "invalidToken"],
    ["TOKEN_EXPIRED", "invalidToken"],
    ["account_not_linked", "googleNotLinked"],
    ["unable_to_create_session", "googleTwoFactor"],
    ["ACCOUNT_SUSPENDED", "accountSuspended"],
    ["PERSONAL_COPY", "personalCopy"],
    ["ACCOUNT_LIMIT", "accountLimit"],
  ])("maps %s to %s", (code, key) => {
    expect(authErrorKey({ status: 400, code })).toBe(key);
  });

  it("falls back to a generic message", () => {
    expect(authErrorKey({ status: 500, code: "SOMETHING_NEW" })).toBe("generic");
    expect(authErrorKey(null)).toBe("generic");
  });

  it("has an English message for every key", () => {
    const keys = [
      "signupClosed",
      "personalCopy",
      "accountLimit",
      "invalidCredentials",
      "accountExists",
      "passwordLength",
      "invalidCode",
      "locked",
      "sessionExpired",
      "rateLimited",
      "emailNotVerified",
      "googleNotLinked",
      "googleTwoFactor",
      "invalidToken",
      "generic",
    ] as const;
    for (const key of keys) expect(en.auth.errors[key]).toBeTruthy();
  });
});
