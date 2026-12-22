"use server";

import { refresh } from "next/cache";
import { requireMember } from "@/server/auth/session";
import { catalogSettingsInputSchema } from "@/server/domain/catalog";
import { saveCatalogSettings } from "@/server/services/catalog";

export type CatalogSaveState =
  | { status: "idle" | "saved" }
  | { status: "error"; error: "plan_needed" | "track_unavailable" | "invalid" };

/** The whole catalog, as one JSON field the editor fills. Basic can try it but not save it. */
export async function saveCatalogAction(
  _previous: CatalogSaveState,
  formData: FormData,
): Promise<CatalogSaveState> {
  const { membership } = await requireMember();
  const parsed = catalogSettingsInputSchema.safeParse(formData.get("settings"));
  if (!parsed.success) return { status: "error", error: "invalid" };
  const saved = await saveCatalogSettings(membership.workspaceId, parsed.data);
  if (!saved.ok) return { status: "error", error: saved.error };
  refresh();
  return { status: "saved" };
}
