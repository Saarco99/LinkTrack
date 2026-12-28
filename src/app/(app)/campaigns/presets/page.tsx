import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/pixel/empty-state";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { listPresets } from "@/server/repositories/campaign-presets";
import { settingsLine } from "../settings-line";

export default async function PresetsPage({ searchParams }: PageProps<"/campaigns/presets">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/campaigns"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("campaigns.backToList")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PageTitle tagline="presets">{t("campaigns.presets.title")}</PageTitle>
          <Link href="/campaigns/presets/new" className={buttonVariants()}>
            {t("campaigns.presets.new")}
          </Link>
        </div>
        <p className="max-w-2xl text-muted-foreground">{t("campaigns.presets.description")}</p>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <Presets searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Presets({ searchParams }: Pick<PageProps<"/campaigns/presets">, "searchParams">) {
  const [{ membership }, params, t, tSettings] = await Promise.all([
    requireMember(),
    searchParams,
    getTranslations("campaigns.presets"),
    getTranslations("campaigns.settings"),
  ]);
  const presets = await listPresets(membership.workspaceId);
  return (
    <>
      {params.saved === "1" ? (
        <Alert role="status">
          <AlertDescription>{t("saved")}</AlertDescription>
        </Alert>
      ) : null}
      {presets.length === 0 ? (
        <EmptyState
          action={
            <Link href="/campaigns/presets/new" className={buttonVariants()}>
              {t("emptyAdd")}
            </Link>
          }
        >
          {t("empty")}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border pixel-box border">
          {presets.map((preset) => (
            <li key={preset.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <Link
                href={`/campaigns/presets/${preset.id}`}
                className="font-medium hover:underline"
              >
                {preset.name}
              </Link>
              <span className="min-w-0 text-sm text-muted-foreground">
                {preset.listName ? t("toList", { list: preset.listName }) : t("pickEachTime")}
                {" · "}
                {settingsLine(tSettings, preset)}
              </span>
              {preset.autoDraftOnNewTrack ? <Badge>{t("autoBadge")}</Badge> : null}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
