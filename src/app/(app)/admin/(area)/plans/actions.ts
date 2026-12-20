"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { readForm, type FieldErrors, type FormValues } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import {
  parsePlanForm,
  PLAN_FORM_FIELDS,
  planChanges,
  shownPlans,
  type PlanChange,
  type ShownPlan,
} from "@/server/domain/plan-settings";
import type { PlanId } from "@/server/domain/plans";
import { loadPlanCatalog, savePlanCatalog } from "@/server/repositories/plan-settings";
import { ownPlanText } from "@/server/services/plan-names";
import { workspacesOverLimit } from "@/server/services/plans";

export interface PlanPreview {
  /** The saved version these changes are against. */
  version: number;
  plans: ShownPlan[];
  showPrices: boolean;
  changes: PlanChange[];
  overLimit: Record<PlanId, number>;
}

export type PlanFormState =
  | { status: "idle" | "saved" }
  | { status: "editing"; values: FormValues }
  | { status: "error"; values: FormValues; fieldErrors: FieldErrors; formError?: string }
  | { status: "preview"; values: FormValues; preview: PlanPreview };

const versionSchema = z.coerce.number().int().min(0);

/**
 * One form, two steps: "preview" checks the values and shows what they change,
 * "confirm" checks the same values again and saves them. "edit" goes back.
 */
export async function planSettingsAction(
  _previous: PlanFormState,
  formData: FormData,
): Promise<PlanFormState> {
  const { user } = await requireAdmin();
  const { values, input } = readForm(formData, PLAN_FORM_FIELDS);
  const intent = formData.get("intent");
  if (intent === "edit") return { status: "editing", values };

  const parsed = parsePlanForm(input, await ownPlanText());
  if (!parsed.ok) return { status: "error", values, fieldErrors: parsed.fieldErrors };
  const failed = (formError: string): PlanFormState => ({
    status: "error",
    values,
    fieldErrors: {},
    formError,
  });
  const version = versionSchema.safeParse(formData.get("version"));
  if (!version.success) return failed("changed_meanwhile");

  if (intent === "confirm") {
    const saved = await savePlanCatalog({
      catalog: parsed.catalog,
      version: version.data,
      actorUserId: user.id,
    });
    refresh();
    return saved.ok ? { status: "saved" } : failed(saved.code);
  }

  const stored = await loadPlanCatalog();
  if (stored.version !== version.data) {
    refresh();
    return failed("changed_meanwhile");
  }
  const changes = planChanges(stored.catalog, parsed.catalog);
  if (changes.length === 0) return failed("no_changes");
  return {
    status: "preview",
    values,
    preview: {
      version: stored.version,
      plans: shownPlans(parsed.catalog),
      showPrices: parsed.catalog.showPrices,
      changes,
      overLimit: await workspacesOverLimit(parsed.catalog),
    },
  };
}
