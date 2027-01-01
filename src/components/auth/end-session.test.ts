import { beforeEach, expect, it, vi } from "vitest";
import { endSession } from "./end-session";

const { signOut, stopNotifications } = vi.hoisted(() => ({
  signOut: vi.fn(),
  stopNotifications: vi.fn(),
}));
vi.mock("@/lib/auth-client", () => ({ authClient: { signOut } }));
vi.mock("@/lib/phone-notifications", () => ({ stopNotifications }));
beforeEach(() => vi.clearAllMocks());

it("ends the notifications with the sign-in", async () => {
  signOut.mockResolvedValue({ data: { success: true }, error: null });
  expect(await endSession()).toBe(true);
  expect(stopNotifications).toHaveBeenCalledOnce();
});

it("changes nothing when LinkTrack does not answer", async () => {
  signOut.mockResolvedValue({ data: null, error: { status: 503 } });
  expect(await endSession()).toBe(false);
  expect(stopNotifications).not.toHaveBeenCalled();
});

it("goes on when the sign-in had already ended", async () => {
  signOut.mockResolvedValue({ data: null, error: { status: 400 } });
  expect(await endSession()).toBe(true);
  expect(stopNotifications).toHaveBeenCalledOnce();
});
