import { ActionForm } from "@/components/action-form";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { subjectValue } from "@/server/domain/campaign-subject";
import { listPresets } from "@/server/repositories/campaign-presets";
import {
  countReleaseLinks,
  getRelease,
  listTracksForRelease,
} from "@/server/repositories/releases";
import { draftFromPresetAction } from "../../../campaigns/presets/actions";
import { setReleaseArchivedAction, updateReleaseAction } from "../actions";
import { ReleaseEditor } from "../release-editor";

export default async function ReleasePage({
  params,
  searchParams,
}: PageProps<"/tracks/releases/[releaseId]">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <ReleaseDetail params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function ReleaseDetail({
  params,
  searchParams,
}: Pick<PageProps<"/tracks/releases/[releaseId]">, "params" | "searchParams">) {
  const [{ releaseId }, { created }, { membership }, t, format] = await Promise.all([
    params,
    searchParams,
    requireMember(),
    getTranslations("releases"),
    getFormatter(),
  ]);
  if (!z.uuid().safeParse(releaseId).success) notFound();
  const { workspaceId } = membership;
  const [release, library, presets, links] = await Promise.all([
    getRelease(workspaceId, releaseId),
    listTracksForRelease(workspaceId),
    listPresets(workspaceId),
    countReleaseLinks(workspaceId, releaseId),
  ]);
  if (!release) notFound();
  const archived = release.archivedAt !== null;
  const silent = release.tracks.filter((track) => !track.ready);
  const subject = subjectValue({ releaseId: release.id });

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/tracks/releases"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("backToList")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PageTitle tagline="release">{release.title}</PageTitle>
          <ActionForm action={setReleaseArchivedAction.bind(null, release.id, !archived)}>
            <Button type="submit" variant="outline">
              {archived ? t("unarchive") : t("archive")}
            </Button>
          </ActionForm>
        </div>
      </div>
      {created === "1" && !archived ? (
        <Alert role="status">
          <AlertDescription>
            {silent.length === 0
              ? t("created")
              : t("createdWithoutAudio", {
                  tracks: format.list(silent.map(({ title }) => title)),
                  count: silent.length,
                })}
          </AlertDescription>
        </Alert>
      ) : null}
      {archived ? (
        <Alert>
          <AlertDescription>{t("archivedNotice")}</AlertDescription>
        </Alert>
      ) : (
        <section aria-labelledby="send-heading" className="flex flex-col gap-3">
          <h2 id="send-heading" className="font-pixel text-xl">
            {t("send.heading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("send.hint")}</p>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/campaigns/new?${new URLSearchParams({ send: subject })}`}
              className={buttonVariants()}
            >
              {t("send.start")}
            </Link>
            {presets.map((preset) => (
              <ActionForm key={preset.id} action={draftFromPresetAction}>
                <input type="hidden" name="presetId" value={preset.id} />
                <input type="hidden" name="trackId" value={subject} />
                <Button type="submit" variant="secondary" className="max-w-full">
                  <span className="truncate">{t("send.withPreset", { preset: preset.name })}</span>
                </Button>
              </ActionForm>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="tracks-heading" className="flex flex-col gap-4">
        <h2 id="tracks-heading" className="font-pixel text-xl">
          {t("form.heading")}
        </h2>
        {links > 0 ? (
          <Alert role="note">
            <AlertDescription>{t("form.live", { count: links })}</AlertDescription>
          </Alert>
        ) : null}
        <ReleaseEditor
          action={updateReleaseAction.bind(null, release.id)}
          initial={{ title: release.title, tracks: release.tracks }}
          library={library}
          mode="edit"
        />
      </section>
    </>
  );
}
