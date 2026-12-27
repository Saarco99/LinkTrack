import { beforeEach, describe, expect, it, vi } from "vitest";

const { getOAuthState } = vi.hoisted(() => ({ getOAuthState: vi.fn() }));
vi.mock("better-auth/api", () => ({ getOAuthState }));

const { signUpTimeZone } = await import("./sign-up-time-zone");

beforeEach(() => {
  getOAuthState.mockReset();
});

describe("signUpTimeZone", () => {
  it("reads the zone the sign-up form sent", async () => {
    const context = { path: "/sign-up/email", body: { name: "Nova", timeZone: "Europe/Berlin" } };
    await expect(signUpTimeZone(context)).resolves.toBe("Europe/Berlin");
    expect(getOAuthState).not.toHaveBeenCalled();
  });

  it("reads the zone kept while the person was at Google", async () => {
    getOAuthState.mockResolvedValue({ callbackURL: "/dashboard", timeZone: "Asia/Tokyo" });
    await expect(signUpTimeZone({ path: "/callback/:id", body: undefined })).resolves.toBe(
      "Asia/Tokyo",
    );
  });

  it("starts without a zone when there is none, or it is not a real one", async () => {
    getOAuthState.mockResolvedValue(null);
    await expect(signUpTimeZone(null)).resolves.toBeUndefined();
    await expect(signUpTimeZone({ path: "/callback/:id" })).resolves.toBeUndefined();
    await expect(
      signUpTimeZone({ path: "/sign-up/email", body: { timeZone: "Nowhere/City" } }),
    ).resolves.toBeUndefined();
  });
});
