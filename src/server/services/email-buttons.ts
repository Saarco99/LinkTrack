import "server-only";
import { setEmailButtons } from "@/server/repositories/email-buttons";
import { hasBenefit } from "./plans";

export type SaveEmailButtonsResult = { ok: true } | { ok: false; error: "plan_needed" };

/** Buttons come with Pro. Turning them off is open to every plan: it only takes away. */
export async function saveEmailButtons(
  workspaceId: string,
  on: boolean,
  options: { now?: Date; plansOn?: boolean } = {},
): Promise<SaveEmailButtonsResult> {
  if (on && !(await hasBenefit(workspaceId, "emailButtons", options.now, options.plansOn))) {
    return { ok: false, error: "plan_needed" };
  }
  await setEmailButtons(workspaceId, on);
  return { ok: true };
}
