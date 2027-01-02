import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PLAN_CATALOG, shownPlans, type PlanCatalog } from "@/server/domain/plan-settings";
import type { PlanFormState } from "./actions";

const { requireAdmin, loadPlanCatalog, savePlanCatalog, workspacesOverLimit } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  loadPlanCatalog: vi.fn(),
  savePlanCatalog: vi.fn(),
  workspacesOverLimit: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/repositories/plan-settings", () => ({ loadPlanCatalog, savePlanCatalog }));
vi.mock("@/server/services/plans", () => ({
  workspacesOverLimit,
  listedPlans: (catalog: PlanCatalog) =>
    shownPlans(catalog, { artistPages: false, sentToYou: false, privatePools: false }),
}));
vi.mock("@/server/services/plan-names", () => ({
  ownPlanText: async () => ({
    basic: { name: "Basic", description: "One" },
    pro: { name: "Pro", description: "Two" },
    max: { name: "Max", description: "Three" },
  }),
}));

const { planSettingsAction } = await import("./actions");

const FORM = {
  version: "3",
  currency: "USD",
  "basic-name": "Basic",
  "basic-description": "One",
  "basic-storage": "1",
  "pro-name": "Pro",
  "pro-description": "Two",
  "pro-storage": "5",
  "max-name": "Max",
  "max-description": "Three",
  "max-storage": "50",
};

function submit(intent: string, changes: Record<string, string> = {}): Promise<PlanFormState> {
  const formData = new FormData();
  for (const [name, value] of Object.entries({ ...FORM, ...changes, intent })) {
    formData.set(name, value);
  }
  return planSettingsAction({ status: "idle" }, formData);
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } });
  loadPlanCatalog.mockResolvedValue({ catalog: DEFAULT_PLAN_CATALOG, version: 3 });
  savePlanCatalog.mockResolvedValue({ ok: true, changes: [] });
  workspacesOverLimit.mockResolvedValue({ basic: 0, pro: 2, max: 0 });
});

describe("planSettingsAction", () => {
  it("does nothing for someone who is not an admin", async () => {
    requireAdmin.mockRejectedValue(new Error("not found"));
    for (const intent of ["preview", "confirm", "edit"]) {
      await expect(submit(intent)).rejects.toThrow("not found");
    }
    expect(loadPlanCatalog).not.toHaveBeenCalled();
    expect(savePlanCatalog).not.toHaveBeenCalled();
  });

  it("previews without saving, and says who would be over the limit", async () => {
    expect(await submit("preview", { "pro-monthlyPrice": "7" })).toMatchObject({
      status: "preview",
      values: { "pro-storage": "5" },
      preview: {
        version: 3,
        showPrices: false,
        overLimit: { pro: 2 },
        plans: [{}, { id: "pro", storageMb: 5120, price: { kind: "hidden" } }, {}],
        changes: [
          { field: "storageMb", plan: "pro", from: 10_240, to: 5120 },
          { field: "monthlyPriceMinor", plan: "pro", from: null, to: 700 },
        ],
      },
    });
    expect(savePlanCatalog).not.toHaveBeenCalled();
  });

  it("checks the values again before it saves", async () => {
    expect(await submit("confirm", { "pro-storage": "0" })).toMatchObject({
      status: "error",
      fieldErrors: { "pro-storage": "storage_invalid" },
    });
    expect(savePlanCatalog).not.toHaveBeenCalled();

    expect(await submit("confirm")).toEqual({ status: "saved" });
    expect(savePlanCatalog).toHaveBeenCalledWith(
      expect.objectContaining({ version: 3, actorUserId: "admin-1" }),
    );
  });

  it("stops when another admin saved first", async () => {
    expect(await submit("preview", { version: "2" })).toMatchObject({
      formError: "changed_meanwhile",
    });
    savePlanCatalog.mockResolvedValue({ ok: false, code: "changed_meanwhile" });
    expect(await submit("confirm")).toMatchObject({ formError: "changed_meanwhile" });
  });

  it("says when there is nothing to save, and goes back with what was typed", async () => {
    expect(await submit("preview", { "pro-storage": "10" })).toMatchObject({
      formError: "no_changes",
    });
    expect(await submit("edit", { "pro-name": "Studio" })).toMatchObject({
      status: "editing",
      values: { "pro-name": "Studio" },
    });
  });
});
