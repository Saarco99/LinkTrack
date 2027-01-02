import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { NeedsPlanBox } from "@/components/needs-plan-box";
import { PageTitle } from "@/components/page-title";
import { requirePrivatePools } from "@/server/auth/session";
import { lowestPlanWith } from "@/server/domain/plans";
import { privatePoolLimits } from "@/server/domain/private-pool";
import { planNames } from "@/server/services/plan-names";
import { isPersonalCopy } from "@/server/services/licence";
import { roomForPools } from "@/server/services/private-pools";
import { makePoolAction } from "../actions";
import { PoolForm } from "../pool-form";

export default async function NewPrivatePoolPage() {
  const { membership } = await requirePrivatePools();
  // Somebody who only listens makes none.
  if (!membership) redirect("/pool/private");
  const [t, { limits, made }] = await Promise.all([
    getTranslations("pool.private"),
    roomForPools(membership.workspaceId),
  ]);
  return (
    <>
      <div className="flex flex-col gap-4">
        <Link
          href="/pool/private"
          className="tap-room self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {t("all")}
        </Link>
        <PageTitle tagline="privatePools">{t("new")}</PageTitle>
      </div>
      {limits.pools === 0 ? (
        <NeedsPlan />
      ) : made > limits.pools ? (
        <p className="max-w-xl">
          {t("plan.over", { count: made, limit: limits.pools, close: made - limits.pools + 1 })}
        </p>
      ) : made === limits.pools ? (
        <p className="max-w-xl">{t("plan.full", { count: made })}</p>
      ) : (
        <>
          <p className="max-w-xl text-sm text-muted-foreground">{t("intro")}</p>
          <p className="max-w-xl text-sm text-muted-foreground">{t("make.learn")}</p>
          <PoolForm
            action={makePoolAction}
            initial={{ name: "", adders: "everybody" }}
            submit={t("make.submit")}
          />
          <p className="max-w-xl text-sm text-muted-foreground">{t("make.later")}</p>
        </>
      )}
    </>
  );
}

async function NeedsPlan() {
  const [t, tCopy, names] = await Promise.all([
    getTranslations("pool.private.plan"),
    getTranslations("personalCopy"),
    planNames(),
  ]);
  if (isPersonalCopy()) return <p className="max-w-xl">{tCopy("privatePools")}</p>;
  const [pro, max] = [privatePoolLimits("pro"), privatePoolLimits("max")];
  return (
    <NeedsPlanBox
      id="needs-plan"
      title={t("title", { plan: names[lowestPlanWith("privatePools")] })}
      link={t("link")}
    >
      {t("text", {
        pro: names.pro,
        proPools: pro.pools,
        proPeople: pro.people,
        max: names.max,
        maxPools: max.pools,
        maxPeople: max.people,
      })}
    </NeedsPlanBox>
  );
}
