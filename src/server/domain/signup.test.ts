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
