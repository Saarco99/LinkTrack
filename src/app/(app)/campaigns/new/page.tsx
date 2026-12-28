import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { EmptyState } from "@/components/pixel/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { subjectValue } from "@/server/domain/campaign-subject";
import { normalizeListName } from "@/server/domain/contacts/lists";
import { listReleaseChoices } from "@/server/repositories/releases";
import { startSettings } from "@/server/domain/campaign-start";
import { listPresets } from "@/server/repositories/campaign-presets";
import {
  getLastCampaignSettings,
  listAccountChoices,
  listTrackChoices,
} from "@/server/repositories/campaigns";
import { accountOption, trackLabel } from "../labels";
import { settingsValues } from "../settings-values";
import { StepNav } from "../step-nav";
import { CampaignSettingsForm } from "./campaign-settings-form";

export default async function NewCampaignPage({ searchParams }: PageProps<"/campaigns/new">) {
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
  const [{ send, list, preset }, { membership }, t] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("campaigns"),
  ]);
  const [tracks, releases, accounts, presets, last] = await Promise.all([
    listTrackChoices(membership.workspaceId),
    listReleaseChoices(membership.workspaceId),
    listAccountChoices(membership.workspaceId),
    listPresets(membership.workspaceId),
    getLastCampaignSettings(membership.workspaceId),
  ]);

  if (tracks.length === 0) {
    return (
      <EmptyState
        action={
          <Link href="/tracks/new" className={buttonVariants()}>
            {t("settings.addTrack")}
          </Link>
        }
      >
        {t("settings.needsSetup")}
      </EmptyState>
    );
  }

  const trackOptions = tracks.map((track) => {
    const title = trackLabel(track.title, track.version);
    return {
      value: track.id,
      title,
      label: track.ready ? title : t("settings.trackWithoutAudio", { track: title }),
    };
  });
  const releaseOptions = releases.map((release) => ({
    value: subjectValue({ releaseId: release.id }),
    title: release.title,
    label: t("settings.releaseOption", { title: release.title, count: release.tracks }),
  }));
  // Started from a list's page: the people step opens on that list.
  const fromList = normalizeListName(typeof list === "string" ? list : "");
  const accountIds = accounts.map((account) => account.id);
  return (
    <CampaignSettingsForm
      // Next.js keeps this page, whatever the address asks for: a form for
      // another track, or after a campaign was started, begins afresh.
      key={JSON.stringify([last?.campaignId, send, list, preset])}
      list={fromList.ok ? fromList.name : null}
      tracks={trackOptions}
      silent={[
        ...tracks.filter((track) => !track.ready).map((track) => track.id),
        ...releases
          .filter((release) => !release.ready)
          .map((release) => subjectValue({ releaseId: release.id })),
      ]}
      releases={releaseOptions}
      selected={
        [...trackOptions, ...releaseOptions].find((option) => option.value === send)?.value ?? null
      }
      accounts={accounts.map(accountOption)}
      presets={presets.map((row) => ({
        id: row.id,
        name: row.name,
        listName: row.listName,
        settings: settingsValues(startSettings({ last, preset: row, accountIds })),
        // Not the settings above: those also change when an account is connected.
        revision: JSON.stringify([row.channelAccountId, row.linkExpiryDays, row.allowDownload]),
      }))}
      preset={presets.find((row) => row.id === preset)?.id ?? null}
      settings={settingsValues(startSettings({ last, accountIds }))}
      remembered={last !== null && !last.downloadsLeftOut}
    />
  );
}
