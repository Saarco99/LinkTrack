import { ActionForm } from "@/components/action-form";
import { getFormatter, getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { byteSizeLabel } from "@/lib/byte-size";
import { GIVEN_PLAN_IDS, grantHasEnded } from "@/server/domain/plans";
import { activeGrant, type ActiveGrant } from "@/server/repositories/billing";
import type { PlanNames } from "@/server/services/plan-names";
import { planCatalog, plansEnabled, planStorageLimit } from "@/server/services/plans";
import { grantPlanAction, revokePlanAction } from "../actions";
import { GrantForm } from "./grant-form";

export async function PlanSection({
  userId,
  workspaceId,
  names,
}: {
  userId: string;
  workspaceId: string | null;
  names: PlanNames;
}) {
  const [t, catalog, grant] = await Promise.all([
    getTranslations("admin.plan"),
    planCatalog(),
    workspaceId ? activeGrant(workspaceId) : null,
  ]);
  const options = GIVEN_PLAN_IDS.map((plan) => ({
    value: plan,
    label: t("option", {
      plan: names[plan],
      storage: byteSizeLabel(planStorageLimit(plan, catalog) ?? 0),
    }),
  }));
  return (
    <section aria-labelledby="plan-heading" className="flex flex-col gap-4">
      <h3 id="plan-heading" className="font-pixel text-base">
        {t("heading")}
      </h3>
      <p className="max-w-prose text-sm text-muted-foreground">{t("explain")}</p>
      {plansEnabled() ? null : (
        <p className="max-w-prose pixel-box border bg-card p-3 text-sm">{t("plansOff")}</p>
      )}
      {workspaceId ? (
        <>
          {grant ? <CurrentGrant userId={userId} grant={grant} plan={names[grant.plan]} /> : null}
          <GrantForm action={grantPlanAction.bind(null, userId)} options={options} />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("errors.no_workspace")}</p>
      )}
    </section>
  );
}

async function CurrentGrant({
  userId,
  grant,
  plan,
}: {
  userId: string;
  grant: ActiveGrant;
  /** The plan's shown name. */
  plan: string;
}) {
  const [t, format] = await Promise.all([getTranslations("admin.plan"), getFormatter()]);
  const ended = grantHasEnded(grant, new Date());
  // The end is stored as the last moment of a UTC day.
  const date = grant.endsAt
    ? format.dateTime(grant.endsAt, { dateStyle: "medium", timeZone: "UTC" })
    : null;
  return (
    <div className="flex min-w-0 flex-col gap-3 pixel-box border bg-card p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-medium">
          {date === null
            ? t("current.forever", { plan })
            : t(ended ? "current.ended" : "current.until", { plan, date })}
        </p>
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {t("current.note", { note: grant.note })}
        </p>
      </div>
      <ActionForm action={revokePlanAction.bind(null, userId)}>
        <Button type="submit" variant="outline">
          {t("remove")}
        </Button>
      </ActionForm>
    </div>
  );
}
