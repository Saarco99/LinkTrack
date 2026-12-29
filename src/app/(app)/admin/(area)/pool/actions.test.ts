import { beforeEach, describe, expect, it, vi } from "vitest";
import { idleFormState } from "@/lib/form";

const { requireAdmin, sendPoolEmails, service } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  sendPoolEmails: vi.fn(),
  service: {
    removeFromPool: vi.fn(),
    keepInPool: vi.fn(),
    putBackInPool: vi.fn(),
    blockFromPool: vi.fn(),
    unblockFromPool: vi.fn(),
  },
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", () => ({ after: (task: () => unknown) => task() }));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/services/pool-emails", () => ({ sendPoolEmails }));
vi.mock("@/server/services/pool-reports", () => service);

const actions = await import("./actions");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const artist = { address: "nova@example.com", name: "Nova" };
const listener = { address: "mara@example.com", name: "Mara" };
const track = "Night Drive";

function withReason(reason: string): FormData {
  const formData = new FormData();
  formData.set("reason", reason);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } });
});

it("does nothing for someone who is not an admin", async () => {
  requireAdmin.mockRejectedValue(new Error("not found"));
  const form = withReason("Not theirs.");
  for (const press of [
    () => actions.removeFromPoolAction(ID, idleFormState, form),
    () => actions.keepInPoolAction(ID),
    () => actions.putBackInPoolAction(ID),
    () => actions.blockFromPoolAction(ID, idleFormState, form),
    () => actions.unblockFromPoolAction(ID),
  ]) {
    await expect(press()).rejects.toThrow("not found");
  }
  for (const work of Object.values(service)) expect(work).not.toHaveBeenCalled();
  expect(sendPoolEmails).not.toHaveBeenCalled();
});

describe("taking a track out", () => {
  it("gives the artist the reason, and the reporter only the decision", async () => {
    service.removeFromPool.mockResolvedValue({
      changed: true,
      track,
      owners: [artist],
      reporters: [listener],
    });
    expect(
      await actions.removeFromPoolAction(ID, idleFormState, withReason(" Not theirs. ")),
    ).toEqual({ status: "saved" });
    expect(service.removeFromPool).toHaveBeenCalledWith({
      trackId: ID,
      adminUserId: "admin-1",
      reason: "Not theirs.",
    });
    await vi.waitFor(() => expect(sendPoolEmails).toHaveBeenCalledTimes(2));
    expect(sendPoolEmails.mock.calls).toEqual([
      [[artist], { kind: "takenOut", track, reason: "Not theirs." }],
      [[listener], { kind: "decidedTakenOut", track }],
    ]);
  });

  it("needs a reason, and says when the track is gone", async () => {
    expect(await actions.removeFromPoolAction(ID, idleFormState, withReason(" "))).toMatchObject({
      status: "error",
      fieldErrors: { reason: "required" },
    });
    expect(service.removeFromPool).not.toHaveBeenCalled();
    service.removeFromPool.mockResolvedValue(null);
    expect(
      await actions.removeFromPoolAction(ID, idleFormState, withReason("Not theirs.")),
    ).toMatchObject({ status: "error", formError: "tooLate", values: { reason: "Not theirs." } });
    expect(sendPoolEmails).not.toHaveBeenCalled();
  });
});

it("tells the reporters that a track stays, and the artist that it is back", async () => {
  service.keepInPool.mockResolvedValue({ track, owners: [], reporters: [listener] });
  await actions.keepInPoolAction(ID);
  service.putBackInPool.mockResolvedValue({ track, owners: [artist], reporters: [] });
  await actions.putBackInPoolAction(ID);
  expect(sendPoolEmails.mock.calls).toEqual([
    [[listener], { kind: "decidedKept", track }],
    [[artist], { kind: "back", track }],
  ]);
});

it("tells a blocked person once", async () => {
  service.blockFromPool.mockResolvedValueOnce(artist).mockResolvedValueOnce(null);
  await actions.blockFromPoolAction(ID, idleFormState, withReason("Again and again."));
  await actions.blockFromPoolAction(ID, idleFormState, withReason("Again and again."));
  expect(sendPoolEmails.mock.calls).toEqual([
    [[artist], { kind: "blocked", reason: "Again and again." }],
  ]);
});
