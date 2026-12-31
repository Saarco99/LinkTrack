import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { connection } from "next/server";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PreparingRefresh } from "@/components/audio/preparing-refresh";
import { WaveformPlayer } from "@/components/audio/waveform-player";
import type { PlayerQueueTrack } from "@/server/domain/audio-queue";
import { listenerPlaybackOf, playbackOf, trackAudioSrc } from "@/server/domain/stream-copy";
import { compactPeaks } from "@/server/domain/audio";
import { ListPager } from "@/components/list-pager";
import { ListSearch } from "@/components/list-search";
import { firstParam, listAddress } from "@/lib/list-address";
import { EmptyState } from "@/components/pixel/empty-state";
import { PageLoading } from "@/components/pixel/page-loading";
import { TrackArtwork } from "@/components/track-artwork";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requireMember } from "@/server/auth/session";
import { listTrackAudio } from "@/server/repositories/track-audio";
import { listTracks } from "@/server/repositories/tracks";
import { marksAreOn } from "@/server/services/marked-downloads";
import { SampleBadge } from "../sample-data/sample-badge";

export default async function TracksPage({ searchParams }: PageProps<"/tracks">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageTitle tagline="tracks">{t("tracks.title")}</PageTitle>
        {/* On a phone the main button sits beside the title, not alone under the others. */}
        <Link href="/tracks/new" className={cn(buttonVariants(), "sm:order-last")}>
          {t("tracks.new")}
        </Link>
        <div className="flex flex-wrap gap-3 max-sm:basis-full sm:ms-auto">
          <Suspense fallback={null}>
            <FindLeakLink />
          </Suspense>
          <Link href="/tracks/releases" className={buttonVariants({ variant: "outline" })}>
            {t("tracks.allReleases")}
          </Link>
          <Link href="/tracks/catalog" className={buttonVariants({ variant: "outline" })}>
            {t("tracks.catalog")}
          </Link>
        </div>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <TrackList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** Only where downloads are marked, which a server knows and a build does not. */
async function FindLeakLink() {
  await connection();
  if (!(await marksAreOn())) return null;
  const t = await getTranslations("tracks");
  return (
    <Link href="/leaks" className={buttonVariants({ variant: "outline" })}>
      {t("findLeak")}
    </Link>
  );
}

async function TrackList({ searchParams }: Pick<PageProps<"/tracks">, "searchParams">) {
  const [params, { membership }, t, format] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("tracks"),
    getFormatter(),
  ]);
  const showArchived = firstParam(params.archived) === "1";
  const query = firstParam(params.q)?.trim().slice(0, 200) ?? "";
  const { tracks, pages } = await listTracks(membership.workspaceId, {
    archived: showArchived,
    query,
    page: Number(firstParam(params.page) ?? 1),
  });
  const audioByTrack = await listTrackAudio(
    membership.workspaceId,
    tracks.map((track) => track.id),
  );
  const compact = new Map(
    [...audioByTrack].map(([trackId, audio]) => [trackId, compactPeaks(audio.peaks)]),
  );
  // Playing on from track to track goes through the tracks of this page.
  const queue = tracks.flatMap<PlayerQueueTrack>((track) => {
    const audio = audioByTrack.get(track.id);
    if (!audio || playbackOf(audio) !== "ready") return [];
    return [
      {
        id: track.id,
        href: `/tracks/${track.id}`,
        src: trackAudioSrc(track.id, audio),
        title: track.title,
        artworkUrl: track.artworkUrl,
        peaks: compact.get(track.id) ?? null,
        durationMs: audio.durationMs,
      },
    ];
  });

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby={showArchived ? "archived-heading" : undefined}
    >
      {showArchived ? (
        <h2 id="archived-heading" className="font-pixel text-xl">
          {t("archivedHeading")}
        </h2>
      ) : null}
      <PreparingRefresh
        active={[...audioByTrack.values()].some((audio) => playbackOf(audio) === "preparing")}
      />
      {/* A list that fits on one page is quicker to read than to search. */}
      {pages.pageCount > 1 || query ? (
        <ListSearch
          action="/tracks"
          label={t("search")}
          query={query}
          hidden={showArchived ? { name: "archived", value: "1" } : undefined}
        />
      ) : null}
      {tracks.length === 0 ? (
        <EmptyState
          action={
            showArchived || query ? undefined : (
              <Link href="/tracks/new" className={buttonVariants()}>
                {t("emptyAdd")}
              </Link>
            )
          }
        >
          {query ? t("emptySearch") : showArchived ? t("emptyArchived") : t("empty")}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {tracks.map((track) => {
            const audio = audioByTrack.get(track.id);
            const playback = audio ? playbackOf(audio) : null;
            return (
              <li key={track.id} className="flex gap-4 pixel-box border bg-card p-3 sm:p-4">
                <TrackArtwork url={track.artworkUrl} />
                {/* On touch screens far enough apart for the title's and the link's room to press. */}
                <div className="flex min-w-0 flex-1 flex-col gap-2 pointer-coarse:gap-6">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link
                      href={`/tracks/${track.id}`}
                      className="tap-room min-w-0 truncate text-base font-semibold hover:underline"
                    >
                      {track.title}
                      {track.version ? (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          · {track.version}
                        </span>
                      ) : null}
                    </Link>
                    <Badge variant={track.status === "unreleased" ? "default" : "secondary"}>
                      {t(`status.${track.status}`)}
                    </Badge>
                    {track.isSample ? <SampleBadge /> : null}
                    <span className="ms-auto text-sm text-muted-foreground">
                      {track.releaseDate
                        ? t("releases", {
                            date: format.dateTime(new Date(`${track.releaseDate}T00:00:00Z`), {
                              dateStyle: "medium",
                              timeZone: "UTC",
                            }),
                          })
                        : t("releaseUnknown")}
                    </span>
                  </div>
                  {audio && playback === "preparing" ? (
                    <p className="text-sm text-muted-foreground">{t("audio.preparingShort")}</p>
                  ) : audio && playback === "failed" ? (
                    <Link
                      href={`/tracks/${track.id}#audio-heading`}
                      className="tap-room self-start text-sm text-destructive underline-offset-4 hover:underline"
                    >
                      {t("audio.copyFailedShort")}
                    </Link>
                  ) : audio ? (
                    <>
                      <WaveformPlayer
                        trackId={track.id}
                        artworkUrl={track.artworkUrl}
                        src={trackAudioSrc(track.id, audio)}
                        title={track.title}
                        peaks={compact.get(track.id) ?? null}
                        durationMs={audio.durationMs}
                        queue={queue}
                        size="compact"
                      />
                      {listenerPlaybackOf(audio) === "failed" ? (
                        <Link
                          href={`/tracks/${track.id}#audio-heading`}
                          className="tap-room self-start text-sm text-destructive underline-offset-4 hover:underline"
                        >
                          {t("audio.listenersFailedShort")}
                        </Link>
                      ) : null}
                    </>
                  ) : track.isSample ? null : (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                      <Link
                        href={`/tracks/${track.id}#audio-heading`}
                        className="tap-room font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {t("audio.add")}
                      </Link>
                      {track.assetCount > 0 ? (
                        <span>{t("linkCount", { count: track.assetCount })}</span>
                      ) : null}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ListPager
        window={pages}
        hrefFor={(page) =>
          listAddress("/tracks", { archived: showArchived ? "1" : "", q: query, page })
        }
      />
      <Link
        href={showArchived ? "/tracks" : "/tracks?archived=1"}
        className="tap-room self-start text-sm text-muted-foreground hover:text-foreground"
      >
        {showArchived ? t("showActive") : t("showArchived")}
      </Link>
    </section>
  );
}
