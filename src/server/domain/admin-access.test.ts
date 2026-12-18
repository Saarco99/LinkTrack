import { describe, expect, it } from "vitest";
import { adminAccess } from "./admin-access";

describe("adminAccess", () => {
  const admin = { platformRole: "admin", twoFactorEnabled: true, suspended: false };

  it("lets in an admin with two-step sign-in on", () => {
    expect(adminAccess(admin)).toBe("allowed");
  });

  it("asks an admin without two-step sign-in to turn it on", () => {
    expect(adminAccess({ ...admin, twoFactorEnabled: false })).toBe("needs_two_factor");
  });

  it("hides the area from everyone else", () => {
    expect(adminAccess({ ...admin, platformRole: null })).toBe("not_found");
    expect(adminAccess({ ...admin, platformRole: "Admin" })).toBe("not_found");
    expect(adminAccess({ ...admin, platformRole: "owner" })).toBe("not_found");
  });

  it("hides the area from a suspended admin", () => {
    expect(adminAccess({ ...admin, suspended: true })).toBe("not_found");
    expect(adminAccess({ ...admin, suspended: true, twoFactorEnabled: false })).toBe("not_found");
  });
});
