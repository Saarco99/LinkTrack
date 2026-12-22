import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { grantPlan } from "@/server/repositories/billing";
import { getEmailButtons, setEmailButtons } from "@/server/repositories/email-buttons";
import { emailButtonsFor, emailButtonsGoOut, saveEmailButtons } from "./email-buttons";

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

describe("emailButtonsGoOut", () => {
  it("is yes only when the artist turned them on and the plan has them", async () => {
    const pro = await createWorkspace();
    await grantPlan({ workspaceId: pro, plan: "pro", endsAt: null, note: "test", grantedBy: null });
    expect(await emailButtonsGoOut(pro, plans)).toBe(false);
    await setEmailButtons(pro, true);
    expect(await emailButtonsGoOut(pro, plans)).toBe(true);

    // A plan that ended keeps the setting, and the buttons stop.
    const basic = await createWorkspace();
    await setEmailButtons(basic, true);
    expect(await emailButtonsGoOut(basic, plans)).toBe(false);
  });
});

describe("emailButtonsFor", () => {
  it("gives the listening link a button, and the catalog link one when the email has it", () => {
    const listen = "https://promo.example.com/l/AAAAAAAAAAAAAAAAAAAAAA";
    const catalog = "https://promo.example.com/c/BBBBBBBBBBBBBBBBBBBBBB";
    expect(emailButtonsFor(listen, null)).toEqual([{ url: listen, label: "Listen" }]);
    expect(emailButtonsFor(listen, catalog)).toEqual([
      { url: listen, label: "Listen" },
      { url: catalog, label: "Hear more" },
    ]);
  });
});
