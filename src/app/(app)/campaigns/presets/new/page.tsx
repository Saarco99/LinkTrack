import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { requireMember } from "@/server/auth/session";
import { startSettings } from "@/server/domain/campaign-start";
import { listPresets, presetStartFrom } from "@/server/repositories/campaign-presets";
import { savePresetAction } from "../actions";
import { presetFormOptions } from "../load";
import { settingsValues } from "../../settings-values";
import { presetText } from "@/i18n/start-texts";
import { PresetForm } from "../preset-form";

export default async function NewPresetPage({ searchParams }: PageProps<"/campaigns/presets/new">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/campaigns/presets"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("campaigns.presets.backToList")}
        </Link>
        <PageTitle tagline="presetNew">{t("campaigns.presets.new")}</PageTitle>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <NewPreset searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewPreset({
  searchParams,
}: Pick<PageProps<"/campaigns/presets/new">, "searchParams">) {
  const [{ from }, { membership }, t, tSettings] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("campaigns.message.starts"),
    getTranslations("campaigns.settings"),
  ]);
  // Offered after a campaign was approved: the form starts with what it had.
  const campaignId = z.uuid().safeParse(from);
  const [options, presets, source] = await Promise.all([
    presetFormOptions(membership.workspaceId),
    listPresets(membership.workspaceId),
    campaignId.success ? presetStartFrom(membership.workspaceId, campaignId.data) : null,
  ]);
  const text = presetText(t);
  const { last, accountIds } = options;
  return (
    <PresetForm
      // Next.js keeps this page, whatever the address asks for: another campaign,
      // or the next preset after one was saved, begins afresh.
      key={`${campaignId.data ?? "new"}:${presets.length}`}
      action={savePresetAction.bind(null, null)}
      lists={options.lists}
      accounts={options.accounts}
      settings={settingsValues(startSettings({ last, preset: source, accountIds }))}
      note={
        source
          ? tSettings("fromCampaign")
          : last && !last.downloadsLeftOut
            ? tSettings("fromLast")
            : undefined
      }
      noListMatched={source !== null && source.listName === null}
      initial={{
        name: source?.listName ?? "",
        listName: source ? (source.listName ?? "") : (options.lists[0]?.value ?? ""),
        // A campaign sent by hand may have no subject; a preset can also send emails.
        subject: source?.subjectTemplate || text.subject,
        body: source?.bodyTemplate ?? text.body,
        autoDraftOnNewTrack: "",
      }}
    />
  );
}
