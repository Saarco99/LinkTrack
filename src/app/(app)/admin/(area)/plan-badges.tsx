import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { grantHasEnded } from "@/server/domain/plans";
import type { AdminWorkspacePlan } from "@/server/services/admin-users";
import type { PlanNames } from "@/server/services/plan-names";

/** The account's plan and where it came from, and what the admin should notice about it. */
export async function PlanBadges({
  workspacePlan,
  names,
}: {
  workspacePlan: AdminWorkspacePlan;
  names: PlanNames;
}) {
  const t = await getTranslations("admin.plan");
  const { plan, source, grant, overLimit } = workspacePlan;
  const name = plan === "unlimited" || plan === "personal" ? t(plan) : names[plan];
  const waiting = source === "unlimited" && grant && !grantHasEnded(grant, new Date());
  return (
    <>
      <Badge variant="outline">
        {source === "paid" || source === "given" ? t(source, { plan: name }) : name}
      </Badge>
      {waiting ? (
        <Badge variant="secondary">{t("waiting", { plan: names[grant.plan] })}</Badge>
      ) : null}
      {overLimit ? <Badge variant="destructive">{t("overLimit")}</Badge> : null}
    </>
  );
}
