import { beforeEach, expect, it, vi } from "vitest";
import { idleFormState } from "@/lib/form";

const { requireAdmin, service } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  service: { takePageDown: vi.fn(), bringPageBack: vi.fn(), keepPage: vi.fn() },
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/services/artist-page-reports", () => service);

const { bringPageBackAction, keepPageAction, takePageDownAction } = await import("./actions");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const because = (reason: string) => {
  const formData = new FormData();
  formData.set("reason", reason);
  return formData;
};

beforeEach(() => {
  vi.resetAllMocks();
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } });
  service.takePageDown.mockResolvedValue(true);
});

it("does nothing for someone who is not an admin", async () => {
  requireAdmin.mockRejectedValue(new Error("not found"));
  await expect(takePageDownAction(ID, idleFormState, because("Not theirs"))).rejects.toThrow();
  await expect(keepPageAction(ID)).rejects.toThrow();
  await expect(bringPageBackAction(ID)).rejects.toThrow();
  for (const step of Object.values(service)) expect(step).not.toHaveBeenCalled();
});

it("needs a reason, which the artist reads", async () => {
  expect(await takePageDownAction(ID, idleFormState, because(" "))).toMatchObject({
    fieldErrors: { reason: "required" },
  });
  expect(service.takePageDown).not.toHaveBeenCalled();
  expect(await takePageDownAction(ID, idleFormState, because("Not theirs"))).toEqual({
    status: "saved",
  });
  expect(service.takePageDown).toHaveBeenCalledWith({
    workspaceId: ID,
    adminUserId: "admin-1",
    reason: "Not theirs",
  });
});

it("says so when another admin was first, or the id is none", async () => {
  service.takePageDown.mockResolvedValue(false);
  for (const id of [ID, "nova"]) {
    expect(await takePageDownAction(id, idleFormState, because("Not theirs"))).toMatchObject({
      formError: "tooLate",
      values: { reason: "Not theirs" },
    });
  }
  expect(service.takePageDown).toHaveBeenCalledTimes(1);
  await keepPageAction("nova");
  await bringPageBackAction("nova");
  expect(service.keepPage).not.toHaveBeenCalled();
  expect(service.bringPageBack).not.toHaveBeenCalled();
});
