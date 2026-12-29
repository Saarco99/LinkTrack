import { beforeEach, describe, expect, it, vi } from "vitest";

const { refresh, requireMember, followDeviceClock } = vi.hoisted(() => ({
  refresh: vi.fn(),
  requireMember: vi.fn(),
  followDeviceClock: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("@/server/repositories/workspace-time-zone", () => ({ followDeviceClock }));

const { followDeviceClockAction } = await import("./clock-actions");

function tell(role: "owner" | "admin" | "member", timeZone: string | null) {
  requireMember.mockResolvedValue({
    user: { id: "user" },
    membership: { workspaceId: "workspace", role },
  });
  return followDeviceClockAction(timeZone);
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("followDeviceClockAction", () => {
  it("follows the owner's device, and draws the page again only after a change", async () => {
    followDeviceClock.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await tell("owner", "Europe/Berlin");
    expect(followDeviceClock).toHaveBeenCalledWith("workspace", "user", "Europe/Berlin");
    expect(refresh).toHaveBeenCalledTimes(1);
    await tell("owner", "Europe/Berlin");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["admin", "Europe/Berlin"],
    ["member", "Europe/Berlin"],
    ["owner", "Nowhere/City"],
    ["owner", null],
  ] as const)("ignores a %s with %s", async (role, zone) => {
    await tell(role, zone);
    expect(followDeviceClock).not.toHaveBeenCalled();
  });
});
