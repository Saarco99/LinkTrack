import Link from "next/link";
import { redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { PageTitle } from "@/components/page-title";
import { PendingButton } from "@/components/pending-button";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireListener } from "@/server/auth/session";
import {
  HISTORY_SHOWN,
  likedTracks,
  playedTracks,
  type LikedTrack,
  type PlayedTrack,
} from "@/server/services/pool-history";
import { takeBackAction } from "../actions";
import { ClearHistory } from "./clear-history";

export default async function MyTracksPage() {
  // Before the title: it would tell of a pool that is off.
  await requireListener();
  const [t, tCommon] = await Promise.all([getTranslations("pool.mine"), getTranslations("common")]);
  return (
    <>
      <PageTitle tagline="poolMine">{t("title")}</PageTitle>
      <Suspense fallback={<PageLoading>{tCommon("loading")}</PageLoading>}>
        <MyTracks />
      </Suspense>
    </>
  );
}

async function MyTracks() {
  const { user, profile, open } = await requireListener();
  if (!profile) redirect("/pool");
  const [t, format, liked, played] = await Promise.all([
    getTranslations("pool.mine"),
    getFormatter(),
    likedTracks(user.id),
    playedTracks(user.id),
  ]);
  return (
    <>
      <section aria-labelledby="liked" className="flex max-w-xl flex-col gap-4">
        <h2 id="liked" className="font-pixel text-2xl">
          {t("liked")}
        </h2>
        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {liked.length === 0 ? t("noneLiked") : null}
        </p>
        <List of={liked} canOpen={open}>
          {(track) => (
            <>
              <p className="text-sm text-success">
                {[track.like ? t("like") : null, track.wouldPlay ? t("wouldPlay") : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <form action={takeBackAction.bind(null, track.entryId, "likes")}>
                <PendingButton
                  variant="ghost"
                  size="sm"
                  aria-label={t("removeLabel", { track: track.title })}
                >
                  {t("remove")}
                </PendingButton>
              </form>
            </>
          )}
        </List>
      </section>
      <section aria-labelledby="played" className="flex max-w-xl flex-col gap-4">
        <h2 id="played" className="font-pixel text-2xl">
          {t("played")}
        </h2>
        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {played.length === 0 ? t("nonePlayed") : null}
        </p>
        <List of={played} canOpen={open}>
          {(track) => (
            <p className="text-sm text-muted-foreground">
              {t(track.depth === 0 ? "heardStart" : track.depth === 100 ? "heardEnd" : "heard", {
                // A day of the pool is a day in UTC, wherever the listener is.
                day: format.dateTime(new Date(`${track.day}T00:00:00Z`), {
                  dateStyle: "medium",
                  timeZone: "UTC",
                }),
                percent: track.depth,
              })}
            </p>
          )}
        </List>
        {played.length === 0 ? null : <ClearHistory />}
      </section>
    </>
  );
}

async function List<Track extends LikedTrack | PlayedTrack>({
  of: tracks,
  canOpen,
  children,
}: {
  of: Track[];
  canOpen: boolean;
  children: (track: Track) => ReactNode;
}) {
  const t = await getTranslations("pool.mine");
  if (tracks.length === 0) return null;
  return (
    <>
      <ul className="flex flex-col gap-5">
        {tracks.map((track) => (
          <li
            key={track.entryId}
            className="flex min-w-0 flex-col items-start gap-1 border-s-2 ps-3"
          >
            <h3 className="font-medium wrap-anywhere">
              {track.inPool && canOpen ? (
                <Link
                  href={`/pool?track=${track.entryId}`}
                  className="inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  <bdi>{track.title}</bdi>
                </Link>
              ) : (
                <bdi>{track.title}</bdi>
              )}
            </h3>
            {track.artist ? (
              <p className="text-sm wrap-anywhere text-muted-foreground">
                <bdi>{track.artist}</bdi>
              </p>
            ) : null}
            {track.inPool ? null : <p className="text-sm text-muted-foreground">{t("left")}</p>}
            {children(track)}
          </li>
        ))}
      </ul>
      {tracks.length < HISTORY_SHOWN ? null : (
        <p className="text-sm text-muted-foreground">{t("newest", { count: HISTORY_SHOWN })}</p>
      )}
    </>
  );
}
