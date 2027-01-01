import { ActionForm } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { startSettings } from "@/server/domain/campaign-start";
import { getPreset } from "@/server/repositories/campaign-presets";
import { deletePresetAction, savePresetAction } from "../actions";
import { presetFormOptions } from "../load";
import { settingsValues } from "../../settings-values";
import { PresetForm } from "../preset-form";

export default async function PresetPage({ params }: PageProps<"/campaigns/presets/[presetId]">) {
  const t = await getTranslations();
  return (
    <>
      <Link
        href="/campaigns/presets"
        className="tap-room text-sm text-muted-foreground hover:text-foreground"
      >
        ← {t("campaigns.presets.backToList")}
      </Link>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <EditPreset params={params} />
      </Suspense>
    </>
  );
}

async function EditPreset({ params }: Pick<PageProps<"/campaigns/presets/[presetId]">, "params">) {
  const [{ presetId }, { membership }, t] = await Promise.all([
    params,
    requireMember(),
    getTranslations("campaigns.presets"),
  ]);
  if (!z.uuid().safeParse(presetId).success) notFound();
  const [preset, options] = await Promise.all([
    getPreset(membership.workspaceId, presetId),
    presetFormOptions(membership.workspaceId),
  ]);
  if (!preset) notFound();
  // A list that is empty right now still shows, so saving does not drop it.
  const lists =
    preset.listName && !options.lists.some((list) => list.value === preset.listName)
      ? [{ value: preset.listName, label: preset.listName }, ...options.lists]
      : options.lists;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageTitle tagline="preset">{preset.name}</PageTitle>
        <ActionForm action={deletePresetAction.bind(null, preset.id)}>
          <Button type="submit" variant="outline">
            {t("delete")}
          </Button>
        </ActionForm>
      </div>
      <PresetForm
        action={savePresetAction.bind(null, preset.id)}
        lists={lists}
        accounts={options.accounts}
        settings={settingsValues(
          startSettings({ last: options.last, preset, accountIds: options.accountIds }),
        )}
        initial={{
          name: preset.name,
          listName: preset.listName ?? "",
          subject: preset.subjectTemplate,
          body: preset.bodyTemplate,
          autoDraftOnNewTrack: preset.autoDraftOnNewTrack ? "on" : "",
        }}
      />
    </>
  );
}
