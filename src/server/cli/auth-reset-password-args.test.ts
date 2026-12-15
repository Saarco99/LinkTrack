import { describe, expect, it } from "vitest";
import { parseResetPasswordArgs } from "./auth-reset-password-args";

describe("parseResetPasswordArgs", () => {
  it("reads the email and leaves 2FA alone by default", () => {
    expect(parseResetPasswordArgs(["owner@example.com"])).toEqual({
      ok: true,
      args: { email: "owner@example.com", disableTwoFactor: false },
    });
  });

  it("accepts --disable-two-factor before or after the email", () => {
    const expected = {
      ok: true,
      args: { email: "owner@example.com", disableTwoFactor: true },
    };
    expect(parseResetPasswordArgs(["owner@example.com", "--disable-two-factor"])).toEqual(expected);
    expect(parseResetPasswordArgs(["--disable-two-factor", "owner@example.com"])).toEqual(expected);
  });

  it("trims whitespace and accepts a -- separator", () => {
    expect(parseResetPasswordArgs(["--", " Owner@Example.com "])).toEqual({
      ok: true,
      args: { email: "Owner@Example.com", disableTwoFactor: false },
    });
  });

  it.each([
    ["no email", []],
    ["two emails", ["owner@example.com", "other@example.com"]],
    ["an invalid email", ["not-an-email"]],
    ["an unknown option", ["owner@example.com", "--force"]],
    ["a value for the flag", ["owner@example.com", "--disable-two-factor=yes"]],
  ])("rejects %s", (_, argv) => {
    const result = parseResetPasswordArgs(argv);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.length).toBeGreaterThan(0);
  });
});
