import { describe, expect, it } from "vitest";
import { decideSignUp, defaultWorkspaceName } from "@/server/domain/signup";

describe("decideSignUp", () => {
  const personal = { max: 1, personal: true };

  it("lets the first account into a personal copy", () => {
    expect(
      decideSignUp({ existingUserCount: 0, allowSignup: false, accountCap: personal }),
    ).toEqual({ allowed: true, reason: "first_user" });
  });

  it("keeps OWNER_EMAIL on a personal copy", () => {
    expect(
      decideSignUp({
        existingUserCount: 0,
        allowSignup: true,
        accountCap: personal,
        ownerEmail: "owner@example.com",
        email: "stranger@example.com",
      }),
    ).toEqual({ allowed: false, reason: "signup_closed" });
  });

  it.each([true, false])(
    "says a personal copy is full after its first account (ALLOW_SIGNUP %s)",
    (allowSignup) => {
      for (const existingUserCount of [1, 3]) {
        expect(decideSignUp({ existingUserCount, allowSignup, accountCap: personal })).toEqual({
          allowed: false,
          reason: "personal_copy",
        });
      }
    },
  );

  it("closes an open licensed copy at its account limit", () => {
    const cap = { max: 3, personal: false };
    expect(decideSignUp({ existingUserCount: 2, allowSignup: true, accountCap: cap })).toEqual({
      allowed: true,
      reason: "open_signup",
    });
    expect(decideSignUp({ existingUserCount: 3, allowSignup: true, accountCap: cap })).toEqual({
      allowed: false,
      reason: "account_limit",
    });
  });

  it("never opens a closed licensed copy below its limit", () => {
    expect(
      decideSignUp({
        existingUserCount: 1,
        allowSignup: false,
        accountCap: { max: 9, personal: false },
      }),
    ).toEqual({ allowed: false, reason: "signup_closed" });
  });

  it("lets the first user in, even when sign-up is closed", () => {
    expect(decideSignUp({ existingUserCount: 0, allowSignup: false })).toEqual({
      allowed: true,
      reason: "first_user",
    });
  });

  it("refuses later users when sign-up is closed", () => {
    expect(decideSignUp({ existingUserCount: 1, allowSignup: false })).toEqual({
      allowed: false,
      reason: "signup_closed",
    });
  });

  it("keeps the first account for the named owner", () => {
    const owner = { existingUserCount: 0, allowSignup: true, ownerEmail: "Owner@Example.com" };
    expect(decideSignUp({ ...owner, email: " owner@example.com " })).toEqual({
      allowed: true,
      reason: "first_user",
    });
    expect(decideSignUp({ ...owner, email: "stranger@example.com" })).toEqual({
      allowed: false,
      reason: "signup_closed",
    });
    // The page shows the form; the address is checked when it is sent.
    expect(decideSignUp(owner)).toEqual({ allowed: true, reason: "first_user" });
  });

  it("lets anyone in after the owner when ALLOW_SIGNUP is on", () => {
    expect(
      decideSignUp({
        existingUserCount: 1,
        allowSignup: true,
        ownerEmail: "owner@example.com",
        email: "artist@example.com",
      }),
    ).toEqual({ allowed: true, reason: "open_signup" });
  });

  it("lets later users in when ALLOW_SIGNUP is on", () => {
    expect(decideSignUp({ existingUserCount: 5, allowSignup: true })).toEqual({
      allowed: true,
      reason: "open_signup",
    });
  });
});

describe("defaultWorkspaceName", () => {
  it("uses the user's name", () => {
    expect(defaultWorkspaceName("  Nova Lights ")).toBe("Nova Lights");
  });

  it("falls back when the name is blank", () => {
    expect(defaultWorkspaceName("   ")).toBe("My workspace");
  });
});
