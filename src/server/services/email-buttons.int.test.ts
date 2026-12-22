import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { grantPlan } from "@/server/repositories/billing";
import { getEmailButtons } from "@/server/repositories/email-buttons";
import { saveEmailButtons } from "./email-buttons";

const plans = { plansOn: true };

describe("saveEmailButtons", () => {
  it("is part of Pro: Basic cannot turn the buttons on", async () => {
    const workspaceId = await createWorkspace();
    expect(await saveEmailButtons(workspaceId, true, plans)).toEqual({
      ok: false,
      error: "plan_needed",
    });
    expect(await getEmailButtons(workspaceId)).toBe(false);
  });

  it("turns them on for Pro, and anyone can turn them off", async () => {
    const workspaceId = await createWorkspace();
    await grantPlan({ workspaceId, plan: "pro", endsAt: null, note: "test", grantedBy: null });
    expect(await saveEmailButtons(workspaceId, true, plans)).toEqual({ ok: true });
    expect(await getEmailButtons(workspaceId)).toBe(true);

    const basic = await createWorkspace();
    expect(await saveEmailButtons(basic, false, plans)).toEqual({ ok: true });
  });
});
