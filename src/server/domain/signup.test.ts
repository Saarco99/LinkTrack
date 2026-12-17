import { describe, expect, it } from "vitest";
import { decideSignUp, defaultWorkspaceName } from "@/server/domain/signup";

describe("decideSignUp", () => {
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
