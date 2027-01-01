import Link from "next/link";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireMember } from "@/server/auth/session";
import { localDateIn } from "@/server/domain/release-day";
import { getTrack } from "@/server/repositories/tracks";
import { listenersOffer } from "@/server/services/pool-out-now";
import { getReleaseDay } from "@/server/services/release-day";
import { saveReleaseDayAction } from "./actions";
import { ReleaseDayForm, type ReleaseDayFormValues } from "./release-day-form";

export default async function ReleaseDayPage({
  params,
}: PageProps<"/tracks/[trackId]/release-day">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <ReleaseDay params={params} />
    </Suspense>
  );
}

async function ReleaseDay({ params }: Pick<PageProps<"/tracks/[trackId]/release-day">, "params">) {
  const [{ trackId }, { membership }, t, tNews] = await Promise.all([
    params,
    requireMember(),
    getTranslations("tracks.releaseDay"),
    getTranslations("pool.news"),
  ]);
  if (!z.uuid().safeParse(trackId).success) notFound();
  const [track, view, listeners] = await Promise.all([
    getTrack(membership.workspaceId, trackId),
    getReleaseDay(membership.workspaceId, trackId),
    listenersOffer(membership.workspaceId, trackId),
  ]);
  if (!track || !view || track.isSample || track.archivedAt !== null) notFound();
  // "Today" is the artist's today.
  await io();
  const today = localDateIn(new Date(), view.timeZone);
  const initial: ReleaseDayFormValues = {
    // Empty at first: today would put the track out for an artist who only adds links.
    releaseDate: view.releaseDaySetAt !== null && view.releaseDate ? view.releaseDate : "",
  };
  for (const link of view.links) {
    initial[`url${link.position}`] = link.url;
    initial[`label${link.position}`] = link.label ?? "";
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href={`/tracks/${track.id}`}
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {track.title}
        </Link>
        <PageTitle tagline="track">{t("title")}</PageTitle>
        <p className="max-w-prose text-muted-foreground">{t("form.intro")}</p>
      </div>
      <ReleaseDayForm
        action={saveReleaseDayAction.bind(null, track.id)}
        initial={initial}
        track={track.title}
        today={today}
        isOut={view.releasedAt !== null}
        listeners={listeners}
        notice={
          listeners
            ? tNews.rich("out_now", {
                hasArtist: listeners.artist ? "yes" : "no",
                track: () => <bdi className="font-medium">{listeners.title}</bdi>,
                artist: () => <bdi>{listeners.artist}</bdi>,
              })
            : null
        }
      />
    </>
  );
}
