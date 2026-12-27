import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireMember, saveWorkspaceTimeZone } = vi.hoisted(() => ({
  requireMember: vi.fn(),
  saveWorkspaceTimeZone: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("@/server/repositories/artist-profile", () => ({ saveArtistProfile: vi.fn() }));
vi.mock("@/server/repositories/workspace-time-zone", () => ({ saveWorkspaceTimeZone }));
vi.mock("@/server/services/artist-picture", () => ({ removeArtistPicture: vi.fn() }));

const { saveTimeZoneAction } = await import("./actions");

function save(role: "owner" | "admin" | "member") {
  requireMember.mockResolvedValue({
    user: { id: "user" },
    membership: { workspaceId: "workspace", role },
  });
  const form = new FormData();
  form.set("timeZone", "Europe/Berlin");
  return saveTimeZoneAction({ status: "idle" }, form);
}

beforeEach(() => {
  vi.resetAllMocks();
  saveWorkspaceTimeZone.mockResolvedValue({ kind: "saved" });
});

describe("saveTimeZoneAction", () => {
  it("saves the zone for the owner", async () => {
    await expect(save("owner")).resolves.toEqual({ status: "saved" });
    expect(saveWorkspaceTimeZone).toHaveBeenCalledWith("workspace", "user", "Europe/Berlin", null);
  });

  it.each(["admin", "member"] as const)("refuses another %s of the workspace", async (role) => {
    await expect(save(role)).resolves.toMatchObject({
      status: "error",
      fieldErrors: { timeZone: "notOwner" },
    });
    expect(saveWorkspaceTimeZone).not.toHaveBeenCalled();
  });
});
