import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { WaveformPlayer } from "@/components/audio/waveform-player";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { listTrackAudio } from "@/server/repositories/track-audio";
import { listTracks } from "@/server/repositories/tracks";

export default async function TracksPage({ searchParams }: PageProps<"/tracks">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t("tracks.title")}</h1>
        <Link href="/tracks/new" className={buttonVariants()}>
          {t("tracks.new")}
        </Link>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <TrackList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function TrackList({ searchParams }: Pick<PageProps<"/tracks">, "searchParams">) {
  const [{ archived }, { membership }, t, format] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("tracks"),
    getFormatter(),
  ]);
  const showArchived = archived === "1";
  const tracks = await listTracks(membership.workspaceId, { archived: showArchived });
  const audioByTrack = await listTrackAudio(
    membership.workspaceId,
    tracks.map((track) => track.id),
  );

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby={showArchived ? "archived-heading" : undefined}
    >
      {showArchived ? (
        <h2 id="archived-heading" className="text-lg font-medium">
          {t("archivedHeading")}
        </h2>
      ) : null}
      {tracks.length === 0 ? (
        <p className="text-muted-foreground">{showArchived ? t("emptyArchived") : t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {tracks.map((track) => {
            const audio = audioByTrack.get(track.id);
            return (
              <li
                key={track.id}
                className="flex flex-col gap-3 rounded-lg border border-border px-4 py-3"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link
                    href={`/tracks/${track.id}`}
                    className="min-w-0 truncate font-medium hover:underline"
                  >
                    {track.title}
                    {track.version ? (
                      <span className="font-normal text-muted-foreground"> · {track.version}</span>
                    ) : null}
                  </Link>
                  <Badge variant={track.status === "unreleased" ? "default" : "secondary"}>
                    {t(`status.${track.status}`)}
                  </Badge>
                  <span className="ms-auto text-sm text-muted-foreground">
                    {track.releaseDate
                      ? t("releases", {
                          date: format.dateTime(new Date(`${track.releaseDate}T00:00:00Z`), {
                            dateStyle: "medium",
                            timeZone: "UTC",
                          }),
                        })
                      : t("linkCount", { count: track.assetCount })}
                  </span>
                </div>
                {audio ? (
                  <WaveformPlayer
                    src={`/api/tracks/${track.id}/audio?v=${audio.id}`}
                    title={track.title}
                    peaks={audio.peaks}
                    durationMs={audio.durationMs}
                    size="compact"
                  />
                ) : (
                  <Link
                    href={`/tracks/${track.id}#audio-heading`}
                    className="self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    {t("audio.add")}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Link
        href={showArchived ? "/tracks" : "/tracks?archived=1"}
        className="self-start text-sm text-muted-foreground hover:text-foreground"
      >
        {showArchived ? t("showActive") : t("showArchived")}
      </Link>
    </section>
  );
}
