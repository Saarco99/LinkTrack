import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { grantHasEnded } from "@/server/domain/plans";
import type { AdminWorkspacePlan } from "@/server/services/admin-users";

/** The account's plan and where it came from, and what the admin should notice about it. */
export async function PlanBadges({ workspacePlan }: { workspacePlan: AdminWorkspacePlan }) {
  const [t, plans] = await Promise.all([getTranslations("admin.plan"), getTranslations("plans")]);
  const { plan, source, grant, overLimit } = workspacePlan;
  const name = plan === "unlimited" ? t("unlimited") : plans(`${plan}.name`);
  const waiting = source === "unlimited" && grant && !grantHasEnded(grant, new Date());
  return (
    <>
      <Badge variant="outline">
        {source === "paid" || source === "given" ? t(source, { plan: name }) : name}
      </Badge>
      {waiting ? (
        <Badge variant="secondary">{t("waiting", { plan: plans(`${grant.plan}.name`) })}</Badge>
      ) : null}
      {overLimit ? <Badge variant="destructive">{t("overLimit")}</Badge> : null}
    </>
  );
}
