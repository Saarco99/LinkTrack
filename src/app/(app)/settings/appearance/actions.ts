"use server";

import { refresh } from "next/cache";
import { requireMember } from "@/server/auth/session";
import { appearanceInputSchema, type Appearance } from "@/server/domain/app-theme";
import { saveAppearance } from "@/server/repositories/appearance";

export type AppearanceState =
  | { status: "idle" }
  | { status: "saved"; appearance: Appearance; savedAt: number }
  | { status: "error"; error: "invalid" };

/** The theme is the person's own, on every workspace: it needs no role, only a session. */
export async function saveAppearanceAction(
  _previous: AppearanceState,
  formData: FormData,
): Promise<AppearanceState> {
  const { user } = await requireMember();
  const parsed = appearanceInputSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { status: "error", error: "invalid" };
  await saveAppearance(user.id, parsed.data);
  refresh();
  return { status: "saved", appearance: parsed.data, savedAt: Date.now() };
}
