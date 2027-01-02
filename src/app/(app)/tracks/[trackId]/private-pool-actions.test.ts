import { beforeEach, expect, it, vi } from "vitest";

const { requireMember, takeOwnTrackOut, refresh } = vi.hoisted(() => ({
  requireMember: vi.fn(),
  takeOwnTrackOut: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("@/server/services/private-pool-tracks", () => ({ takeOwnTrackOut }));

const { takeOutOfPrivatePoolAction } = await import("./private-pool-actions");

const TRACK = "0c7c2d5e-94ab-4f6c-8a55-3f2f0d9b7e21";
const POOL = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";

beforeEach(() => {
  vi.resetAllMocks();
  requireMember.mockResolvedValue({ membership: { workspaceId: "ws-1" } });
  takeOwnTrackOut.mockResolvedValue(true);
});

it("takes the track out in the workspace of whoever is signed in, and says when it did not", async () => {
  expect(await takeOutOfPrivatePoolAction(TRACK, POOL)).toBe(true);
  expect(takeOwnTrackOut).toHaveBeenCalledExactlyOnceWith({
    workspaceId: "ws-1",
    trackId: TRACK,
    poolId: POOL,
  });
  takeOwnTrackOut.mockResolvedValue(false);
  expect(await takeOutOfPrivatePoolAction(TRACK, POOL)).toBe(false);
  // What the page shows was not true any more.
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("does nothing for somebody who is no artist, and with an id that is none", async () => {
  expect(await takeOutOfPrivatePoolAction("1", POOL)).toBe(false);
  expect(await takeOutOfPrivatePoolAction(TRACK, "1")).toBe(false);
  requireMember.mockRejectedValue(new Error("to /sign-in"));
  await expect(takeOutOfPrivatePoolAction(TRACK, POOL)).rejects.toThrow("to /sign-in");
  expect(takeOwnTrackOut).not.toHaveBeenCalled();
});
