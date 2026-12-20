import "server-only";
import { getTranslations } from "next-intl/server";
import type { PlanText } from "@/server/domain/plan-settings";
import type { PlanId } from "@/server/domain/plans";
import { planCatalog } from "./plans";

/** The app's own names and descriptions, for plans an admin gave none. */
export async function ownPlanText(): Promise<Record<PlanId, PlanText>> {
  const t = await getTranslations("plans");
  const textOf = (plan: PlanId) => ({ name: t(`${plan}.name`), description: t(`${plan}.blurb`) });
  return { basic: textOf("basic"), pro: textOf("pro"), max: textOf("max") };
}

export type PlanNames = Record<PlanId, string>;

export async function planNames(): Promise<PlanNames> {
  const [{ plans }, own] = await Promise.all([planCatalog(), ownPlanText()]);
  const nameOf = (plan: PlanId) => plans[plan].name ?? own[plan].name;
  return { basic: nameOf("basic"), pro: nameOf("pro"), max: nameOf("max") };
}
