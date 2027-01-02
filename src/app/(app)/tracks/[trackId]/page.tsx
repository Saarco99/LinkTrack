import { ActionForm } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { Disclosure } from "@/components/disclosure";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { io } from "next/cache";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ListeningHeatMap } from "@/components/tracking/listening-heat-map";
import { TrackSoundCloudSignals } from "@/components/soundcloud/soundcloud-signals";
import { Button, buttonVariants } from "@/components/ui/button";
import { answersPlainPost } from "@/lib/plain-post";
import { poolIsThereForSignedIn, requireMember } from "@/server/auth/session";
import { localDateIn } from "@/server/domain/release-day";
import { listenerPlaybackOf } from "@/server/domain/stream-copy";
import { isAiffLink } from "@/server/domain/track-assets";
import { formatDuration, trackLengthSeconds } from "@/server/domain/track-length";
import { listPresets } from "@/server/repositories/campaign-presets";
import { listTrackAssets, type TrackAssetView } from "@/server/repositories/track-assets";
import { getTrackAudio } from "@/server/repositories/track-audio";
import { loadListeningHeatMap } from "@/server/services/heat-map";
import { storageUsage } from "@/server/services/track-audio";
import { getTrack, type TrackDetails } from "@/server/repositories/tracks";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import { listenersOffer } from "@/server/services/pool-out-now";
import { placesOfTrack } from "@/server/services/private-pool-tracks";
import { getReleaseDay } from "@/server/services/release-day";
import {
  addTrackAssetAction,
  makePrimaryTrackAssetAction,
  removeTrackAssetAction,
  setTrackArchivedAction,
  updateTrackAction,
} from "../actions";
import { draftFromPresetAction } from "../../campaigns/presets/actions";
import { TrackForm, type TrackFormValues } from "../track-form";
import { AddAssetForm } from "./add-asset-form";
import { marksAreOn } from "@/server/services/marked-downloads";
import { AudioUpload } from "./audio-upload";
import { RemoveLink } from "./remove-link";
import { PoolSection } from "./pool-section";
import { PrivatePoolsSection } from "./private-pools-section";
import { ReleaseDaySection } from "./release-day-section";
import { ReportLinksSection, SupportSection } from "./support-section";
import { SampleBadge } from "../../sample-data/sample-badge";

export default async function TrackPage({ params, searchParams }: PageProps<"/tracks/[trackId]">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <TrackDetail params={params} searchParams={searchParams} />
    </Suspense>
  );
}

function formValues(track: TrackDetails): TrackFormValues {
  return {
    title: track.title,
    version: track.version ?? "",
    artistDisplay: track.artistDisplay ?? "",
    status: track.status,
    releaseDate: track.releaseDate ?? "",
    bpm: track.bpm?.toString() ?? "",
    musicalKey: track.musicalKey ?? "",
    genre: track.genre ?? "",
    durationSeconds: track.durationSeconds === null ? "" : formatDuration(track.durationSeconds),
    highlightSeconds: track.highlightSeconds === null ? "" : formatDuration(track.highlightSeconds),
    artworkUrl: track.artworkUrl ?? "",
    notes: track.notes ?? "",
  };
}

async function TrackDetail({
  params,
  searchParams,
}: Pick<PageProps<"/tracks/[trackId]">, "params" | "searchParams">) {
  const [{ trackId }, query, { user, membership, sessionId }, t] = await Promise.all([
    params,
    searchParams,
    requireMember(),
    getTranslations("tracks"),
  ]);
  if (!z.uuid().safeParse(trackId).success) notFound();
  const [
    track,
    assets,
    presets,
    audio,
    storage,
    heatMap,
    heatT,
    releaseDay,
    marksOn,
    timeZone,
    poolIsThere,
    listeners,
    privatePlaces,
    format,
  ] = await Promise.all([
    getTrack(membership.workspaceId, trackId),
    listTrackAssets(membership.workspaceId, trackId),
    listPresets(membership.workspaceId),
    getTrackAudio(membership.workspaceId, trackId),
    storageUsage(membership.workspaceId),
    loadListeningHeatMap(membership.workspaceId, trackId),
    getTranslations("heatMap"),
    getReleaseDay(membership.workspaceId, trackId),
    marksAreOn(),
    getWorkspaceTimeZone(membership.workspaceId),
    poolIsThereForSignedIn(user),
    listenersOffer(membership.workspaceId, trackId),
    placesOfTrack(membership.workspaceId, trackId),
    getFormatter(),
  ]);
  const drafted = Number(query.drafted);
  if (!track) notFound();
  if (track.isSample) return <SampleTrack track={track} />;
  const archived = track.archivedAt !== null;
  const queryId = (value: unknown) =>
    typeof value === "string" && z.uuid().safeParse(value).success ? value : null;
  // "Today" for a new support entry and whether report links have expired.
  await io();
  const now = new Date();
  const answered = answersPlainPost(await headers());

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/tracks"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("backToList")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PageTitle tagline={releaseDay?.releasedAt ? "trackOut" : "track"}>
            {track.title}
            {track.version ? (
              <span className="text-muted-foreground"> · {track.version}</span>
            ) : null}
          </PageTitle>
          <ActionForm action={setTrackArchivedAction.bind(null, track.id, !archived)}>
            <Button type="submit" variant="outline">
              {archived ? t("unarchive") : t("archive")}
            </Button>
          </ActionForm>
        </div>
        {privatePlaces.length > 0 ? (
          <p className="text-sm text-muted-foreground sm:text-end">
            {t("privatePools.archive", { pools: privatePlaces.length })}
          </p>
        ) : null}
      </div>
      {archived ? (
        <Alert>
          <AlertDescription>{t("archivedNotice")}</AlertDescription>
        </Alert>
      ) : null}
      {query.soundcloud === "failed" ? (
        <Alert role="status">
          <AlertDescription>{t("import.linkFailed")}</AlertDescription>
        </Alert>
      ) : null}
      {Number.isInteger(drafted) && drafted > 0 ? (
        <Alert role="status">
          <AlertDescription>
            {t("send.drafted", { count: drafted })}{" "}
            <Link href="/campaigns" className="underline">
              {t("send.review")}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}

      {archived ? null : (
        <section aria-labelledby="send-heading" className="flex flex-col items-start gap-3">
          <h2 id="send-heading" className="sr-only">
            {t("send.heading")}
          </h2>
          <Link
            href={`/campaigns/new?${new URLSearchParams({ send: track.id })}`}
            className={buttonVariants({ size: "lg" })}
          >
            {t("send.heading")}
          </Link>
          {presets.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("send.noPresets")}{" "}
              <Link href="/campaigns/presets/new" className="tap-room underline">
                {t("send.createPreset")}
              </Link>
            </p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {presets.map((preset) => (
                <li key={preset.id}>
                  <ActionForm action={draftFromPresetAction}>
                    <input type="hidden" name="presetId" value={preset.id} />
                    <input type="hidden" name="trackId" value={track.id} />
                    <Button type="submit" variant="outline" className="max-w-full">
                      <span className="truncate">
                        {t("send.withPreset", { preset: preset.name })}
                      </span>
                    </Button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="audio-heading" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="audio-heading" className="font-pixel text-xl">
            {t("audio.heading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("audio.description")}</p>
        </div>
        <AudioUpload
          trackId={track.id}
          trackTitle={track.title}
          artworkUrl={track.artworkUrl}
          audio={
            audio && {
              id: audio.id,
              originalName: audio.originalName,
              contentType: audio.contentType,
              sizeBytes: audio.sizeBytes,
              durationMs: audio.durationMs,
              peaks: audio.peaks,
              streamSizeBytes: audio.streamSizeBytes,
              streamFailed: audio.streamFailed,
            }
          }
          highlight={
            track.highlightSeconds === null
              ? null
              : { seconds: track.highlightSeconds, label: formatDuration(track.highlightSeconds) }
          }
          storage={storage}
          downloads={
            assets.some((asset) => asset.purpose === "download")
              ? null
              : marksOn
                ? "wav"
                : "original"
          }
          hasStreamLink={assets.some((asset) => asset.purpose === "stream")}
        />
        {/* A new file is heard at once, also when there is none now: removing one keeps the places. */}
        {privatePlaces.length > 0 ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {t("privatePools.newFile", {
              pools: format.list(privatePlaces.map(({ name }) => name)),
            })}{" "}
            {privatePlaces.some(({ downloadFile }) => downloadFile !== null)
              ? t("privatePools.newFileDownloads")
              : null}
          </p>
        ) : null}
      </section>

      {heatMap ? (
        <section aria-labelledby="heat-map-heading" className="flex flex-col gap-3">
          <h2 id="heat-map-heading" className="font-pixel text-xl">
            {heatT("title")}
          </h2>
          <div className="pixel-box border p-4">
            <ListeningHeatMap
              map={heatMap.map}
              peaks={heatMap.peaks}
              trackTitle={track.title}
              description={heatT("description")}
              // Lines the strip up with the waveform of the player above.
              inset={audio !== null}
            />
          </div>
        </section>
      ) : null}

      <TrackSoundCloudSignals
        scope={{ workspaceId: membership.workspaceId, sessionId, now }}
        trackId={track.id}
      />

      {releaseDay && !archived ? (
        <ReleaseDaySection
          trackId={track.id}
          view={releaseDay}
          listeners={listeners}
          justSaved={
            query.releaseDay === "out" || query.releaseDay === "scheduled" ? query.releaseDay : null
          }
        />
      ) : null}

      <PoolSection
        workspaceId={membership.workspaceId}
        track={track}
        audio={audio}
        open={poolIsThere}
        marksOn={marksOn}
      />

      <PrivatePoolsSection
        workspaceId={membership.workspaceId}
        userId={user.id}
        trackId={track.id}
        places={privatePlaces}
        archived={archived}
        marksOn={marksOn}
      />

      <section aria-labelledby="assets-heading" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="assets-heading" className="font-pixel text-xl">
            {t("assets.heading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("assets.description")}</p>
        </div>
        <AssetList
          assets={assets}
          trackTitle={track.title}
          uploaded={audio !== null && listenerPlaybackOf(audio) !== "failed"}
          aiffNote={aiffNoteFor(track, audio)}
        />
        <AddAssetForm action={addTrackAssetAction.bind(null, track.id)} />
        <ul className="flex list-disc flex-col gap-1 ps-5 text-xs text-muted-foreground">
          <li>{t("assets.soundcloudNote")}</li>
          <li>{t("assets.dropboxNote")}</li>
        </ul>
      </section>

      <SupportSection
        workspaceId={membership.workspaceId}
        trackId={track.id}
        editId={queryId(query.editSupport)}
        fromContactId={queryId(query.supportFrom)}
        saved={query.support === "saved"}
        answered={answered}
        today={localDateIn(now, timeZone)}
      />

      <ReportLinksSection
        workspaceId={membership.workspaceId}
        trackId={track.id}
        now={now}
        answered={answered}
      />

      <section aria-labelledby="details-heading">
        <Disclosure
          heading={
            <h2 id="details-heading" className="font-pixel text-xl">
              {t("form.detailsHeading")}
            </h2>
          }
          note={t("form.detailsNote")}
          defaultOpen={answered}
        >
          <TrackForm
            action={updateTrackAction.bind(null, track.id)}
            initial={formValues(track)}
            mode="edit"
            releaseDaySet={track.releaseDaySetAt !== null}
            fileSeconds={trackLengthSeconds(null, audio?.durationMs ?? null)}
          />
        </Disclosure>
      </section>
    </>
  );
}

/** The sample track is for looking at only: no audio, nothing to send or edit. */
async function SampleTrack({ track }: { track: TrackDetails }) {
  const [t, tSample] = await Promise.all([
    getTranslations("tracks"),
    getTranslations("sampleData.track"),
  ]);
  const facts = [
    ["genre", track.genre],
    ["bpm", track.bpm?.toString() ?? null],
    ["musicalKey", track.musicalKey],
    ["duration", track.durationSeconds === null ? null : formatDuration(track.durationSeconds)],
  ] as const;
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/tracks"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("backToList")}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <PageTitle tagline="track">
            {track.title}
            {track.version ? (
              <span className="text-muted-foreground"> · {track.version}</span>
            ) : null}
          </PageTitle>
          <SampleBadge />
        </div>
      </div>
      <Alert role="note">
        <AlertTitle>{tSample("title")}</AlertTitle>
        <AlertDescription>{tSample("description")}</AlertDescription>
      </Alert>
      <dl className="grid grid-cols-2 gap-4 pixel-box border bg-card p-4 sm:grid-cols-4">
        {facts.map(([key, value]) =>
          value === null ? null : (
            <div key={key} className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">{t(`form.fields.${key}`)}</dt>
              <dd>{value}</dd>
            </div>
          ),
        )}
      </dl>
      <Link href="/tracks/new" className="tap-room self-start text-sm text-primary hover:underline">
        {t("new")}
      </Link>
    </>
  );
}

type AiffNote = "upload" | "uploadFailed";

/**
 * What to say under an AIFF link that listeners hear, or null when they hear
 * something else: the uploaded file, also in the few minutes it is being
 * prepared, or the stores once the track is out.
 */
function aiffNoteFor(
  track: TrackDetails,
  audio: Parameters<typeof listenerPlaybackOf>[0] | null,
): AiffNote | null {
  if (track.releasedAt !== null) return null;
  if (audio === null) return "upload";
  return listenerPlaybackOf(audio) === "failed" ? "uploadFailed" : null;
}

async function AssetList({
  assets,
  trackTitle,
  uploaded,
  aiffNote,
}: {
  assets: TrackAssetView[];
  trackTitle: string;
  /** The track has an uploaded file, so no link is needed. */
  uploaded: boolean;
  aiffNote: AiffNote | null;
}) {
  const t = await getTranslations("tracks.assets");
  if (assets.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">{t(uploaded ? "emptyWithUpload" : "empty")}</p>
    );
  }
  return (
    <ul className="flex flex-col divide-y divide-border pixel-box border">
      {assets.map((asset) => (
        <li key={asset.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1 truncate font-mono text-sm" dir="ltr">
            {asset.display}
          </span>
          <Badge variant="outline">{t(`kind.${asset.kind}`)}</Badge>
          <Badge variant="secondary">{t(`purpose.${asset.purpose}`)}</Badge>
          {asset.isPrimary ? <Badge>{t("primary")}</Badge> : null}
          {asset.purpose === "stream" && !asset.isPrimary ? (
            <ActionForm action={makePrimaryTrackAssetAction.bind(null, asset.id)}>
              <Button
                type="submit"
                variant="ghost"
                size="sm"
                aria-label={t("makePrimaryLabel", { link: asset.display })}
              >
                {t("makePrimary")}
              </Button>
            </ActionForm>
          ) : null}
          <RemoveLink
            action={removeTrackAssetAction.bind(null, asset.id)}
            link={asset.display}
            trackTitle={trackTitle}
          />
          {aiffNote && asset.isPrimary && isAiffLink(asset) ? (
            <p role="status" className="basis-full text-sm text-warning">
              {t(`aiffNote.${aiffNote}`)}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
