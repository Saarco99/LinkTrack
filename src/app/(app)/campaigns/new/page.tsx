import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { requireMember } from "@/server/auth/session";
import { subjectValue } from "@/server/domain/campaign-subject";
import { normalizeListName } from "@/server/domain/contacts/lists";
import { listReleaseChoices } from "@/server/repositories/releases";
import { listAccountChoices, listTrackChoices } from "@/server/repositories/campaigns";
import { trackLabel } from "../labels";
import { StepNav } from "../step-nav";
import { CampaignSettingsForm } from "./campaign-settings-form";

export default async function NewCampaignPage({ searchParams }: PageProps<"/campaigns/new">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/campaigns" className="text-sm text-muted-foreground hover:text-foreground">
          ← {t("campaigns.backToList")}
        </Link>
        <PageTitle tagline="campaignNew">{t("campaigns.new")}</PageTitle>
        <StepNav
          campaignId={null}
          done={{ details: false, recipients: false, message: false, review: false }}
        />
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <NewCampaign searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewCampaign({ searchParams }: Pick<PageProps<"/campaigns/new">, "searchParams">) {
  const [{ send, list }, { membership }, t] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("campaigns"),
  ]);
  const [tracks, releases, accounts] = await Promise.all([
    listTrackChoices(membership.workspaceId),
    listReleaseChoices(membership.workspaceId),
    listAccountChoices(membership.workspaceId),
  ]);

  if (tracks.length === 0 || accounts.length === 0) {
    return (
      <Alert>
        <AlertDescription className="flex flex-col gap-2">
          <span>{t("settings.needsSetup")}</span>
          <ul className="list-disc ps-5">
            {tracks.length === 0 ? (
              <li>
                <Link href="/tracks/new" className="underline">
                  {t("settings.addTrack")}
                </Link>
              </li>
            ) : null}
            {accounts.length === 0 ? (
              <li>
                <Link href="/settings/email" className="underline">
                  {t("settings.addAccount")}
                </Link>
              </li>
            ) : null}
          </ul>
        </AlertDescription>
      </Alert>
    );
  }

  const trackOptions = tracks.map((track) => ({
    value: track.id,
    label: track.hasStream
      ? trackLabel(track.title, track.version)
      : t("settings.trackWithoutStream", { track: trackLabel(track.title, track.version) }),
  }));
  const releaseOptions = releases.map((release) => ({
    value: subjectValue({ releaseId: release.id }),
    label: t("settings.releaseOption", { title: release.title, count: release.tracks }),
  }));
  // Started from a list's page: the people step opens on that list.
  const fromList = normalizeListName(typeof list === "string" ? list : "");
  return (
    <CampaignSettingsForm
      list={fromList.ok ? fromList.name : null}
      tracks={trackOptions}
      releases={releaseOptions}
      selected={
        [...trackOptions, ...releaseOptions].find((option) => option.value === send)?.value ?? null
      }
      accounts={accounts.map((account) => ({
        value: account.id,
        label: `${account.label} <${account.fromEmail}>`,
      }))}
    />
  );
}
