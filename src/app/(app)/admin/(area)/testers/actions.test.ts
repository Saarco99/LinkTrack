import { beforeEach, expect, it, vi } from "vitest";
import { idleFormState } from "@/lib/form";

const { requireAdmin, testers } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  testers: { addTester: vi.fn(), setTesterFeature: vi.fn(), removeTester: vi.fn() },
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/repositories/testers", () => testers);

const actions = await import("./actions");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";

function filled(email: string, ...features: string[]): FormData {
  const formData = new FormData();
  formData.set("email", email);
  for (const feature of features) formData.append("features", feature);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } });
});

it("does nothing for someone who is not an admin", async () => {
  requireAdmin.mockRejectedValue(new Error("not found"));
  for (const press of [
    () => actions.addTesterAction(idleFormState, filled("mara@example.com", "pool")),
    () => actions.setTesterFeatureAction("mara@example.com", "pool", true),
    () => actions.removeTesterAction(ID),
  ]) {
    await expect(press()).rejects.toThrow("not found");
  }
  for (const work of Object.values(testers)) expect(work).not.toHaveBeenCalled();
});

it("adds an address, however it was pasted, for what was ticked", async () => {
  testers.addTester.mockResolvedValue(true);
  const form = filled(" Mara Voss <Mara@Example.com> ", "artistPages", "everything");
  expect(await actions.addTesterAction(idleFormState, form)).toEqual({ status: "saved" });
  expect(testers.addTester).toHaveBeenCalledWith({
    email: "mara@example.com",
    features: ["artistPages"],
    adminUserId: "admin-1",
  });
});

it("keeps what was typed and ticked after a mistake, and names every mistake", async () => {
  expect(
    await actions.addTesterAction(idleFormState, filled("mara@example", "artistPages")),
  ).toEqual({
    status: "error",
    values: { email: "mara@example", features: "artistPages" },
    fieldErrors: { email: "invalid" },
  });
  expect(await actions.addTesterAction(idleFormState, filled(""))).toMatchObject({
    fieldErrors: { email: "invalid", features: "none" },
  });
  expect(await actions.addTesterAction(idleFormState, filled("mara@example.com"))).toMatchObject({
    fieldErrors: { features: "none" },
  });
  expect(testers.addTester).not.toHaveBeenCalled();
  testers.addTester.mockResolvedValue(false);
  expect(
    await actions.addTesterAction(idleFormState, filled("mara@example.com", "pool")),
  ).toMatchObject({ status: "error", fieldErrors: { email: "already" } });
});

it("turns one feature on or off, and only one there is", async () => {
  await actions.setTesterFeatureAction("Mara@example.com", "pool", false);
  expect(testers.setTesterFeature).toHaveBeenCalledExactlyOnceWith({
    email: "mara@example.com",
    feature: "pool",
    isOn: false,
    adminUserId: "admin-1",
  });
  await actions.setTesterFeatureAction("mara", "pool", true);
  await actions.setTesterFeatureAction("mara@example.com", "admin" as "pool", true);
  expect(testers.setTesterFeature).toHaveBeenCalledOnce();
});

it("takes somebody off by id", async () => {
  await actions.removeTesterAction("not-an-id");
  expect(testers.removeTester).not.toHaveBeenCalled();
  await actions.removeTesterAction(ID);
  expect(testers.removeTester).toHaveBeenCalledWith({ id: ID, adminUserId: "admin-1" });
});
