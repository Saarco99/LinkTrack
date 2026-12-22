import { beforeEach, describe, expect, it, vi } from "vitest";
import { idleFormState } from "@/lib/form";

const { requireAdmin, givePlan, removeGivenPlan, isPersonalCopy } = vi.hoisted(() => ({
  isPersonalCopy: vi.fn(),
  requireAdmin: vi.fn(),
  givePlan: vi.fn(),
  removeGivenPlan: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/services/admin-users", () => ({ givePlan, removeGivenPlan }));
vi.mock("@/server/services/licence", () => ({ isPersonalCopy }));

const { grantPlanAction, revokePlanAction } = await import("./actions");

const USER_ID = "7f3f1a52-2f0e-4a3b-9c39-0d8c1c3a5b11";

function give(fields: Record<string, string>, userId = USER_ID) {
  const formData = new FormData();
  for (const [name, value] of Object.entries({ plan: "pro", endsAt: "", note: "Beta tester" })) {
    formData.set(name, fields[name] ?? value);
  }
  return grantPlanAction(userId, idleFormState, formData);
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } });
  givePlan.mockResolvedValue({ ok: true });
  isPersonalCopy.mockReturnValue(false);
});

describe("grantPlanAction", () => {
  it("does nothing for someone who is not an admin", async () => {
    requireAdmin.mockRejectedValue(new Error("not found"));
    await expect(give({})).rejects.toThrow("not found");
    await expect(revokePlanAction(USER_ID)).rejects.toThrow("not found");
    expect(givePlan).not.toHaveBeenCalled();
    expect(removeGivenPlan).not.toHaveBeenCalled();
  });

  it("gives nothing on a personal copy, which has no plans", async () => {
    isPersonalCopy.mockReturnValue(true);
    expect(await give({})).toMatchObject({ status: "error", formError: "not_found" });
    expect(givePlan).not.toHaveBeenCalled();
  });

  it("gives a plan with no end date, or through its last day", async () => {
    expect(await give({})).toEqual({ status: "saved" });
    const given = { actorUserId: "admin-1", userId: USER_ID, plan: "pro", note: "Beta tester" };
    expect(givePlan).toHaveBeenLastCalledWith({ ...given, endsAt: null });

    expect(await give({ plan: "max", endsAt: "2999-01-31" })).toEqual({ status: "saved" });
    expect(givePlan).toHaveBeenLastCalledWith({
      ...given,
      plan: "max",
      endsAt: new Date("2999-01-31T23:59:59.999Z"),
    });
  });

  it.each([
    [{ note: " " }, { note: "note_required" }],
    [{ note: "ab" }, { note: "note_required" }],
    [{ note: "a".repeat(201) }, { note: "note_too_long" }],
    [{ plan: "basic" }, { plan: "plan_required" }],
    [{ endsAt: "2020-01-01" }, { endsAt: "end_in_past" }],
    [{ endsAt: "2027-02-31" }, { endsAt: "end_invalid" }],
  ])("refuses %j", async (fields, fieldErrors) => {
    expect(await give(fields)).toMatchObject({ status: "error", fieldErrors });
    expect(givePlan).not.toHaveBeenCalled();
  });

  it("reports an account that cannot get a plan", async () => {
    givePlan.mockResolvedValue({ ok: false, code: "no_workspace" });
    expect(await give({})).toMatchObject({ status: "error", formError: "no_workspace" });
    expect(await give({}, "not-an-id")).toMatchObject({ formError: "not_found" });
  });
});
