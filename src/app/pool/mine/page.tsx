import Link from "next/link";
import { redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { OutNowLinks } from "@/components/listen/out-now-links";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireListener } from "@/server/auth/session";
import {
  hasHistory,
  HISTORY_SHOWN,
  likedTracks,
  playedTracks,
  type LikedTrack,
  type PlayedTrack,
} from "@/server/services/pool-history";
import { clearHistoryAction, takeBackLikesAction } from "../actions";
import { OwnList, TakeBack } from "../own-list";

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
  const [t, format, liked, played, canClear] = await Promise.all([
    getTranslations("pool.mine"),
    getFormatter(),
    likedTracks(user.id),
    playedTracks(user.id),
    hasHistory(user.id),
  ]);
  return (
    <>
      <OwnList id="liked" title={t("liked")}>
        {liked.length > 0 ? null : (
          <p className="text-sm text-muted-foreground">{t("noneLiked")}</p>
        )}
        <List of={liked} canOpen={open}>
          {(track) => (
            <>
              <p className="text-sm text-success">
                {[track.like ? t("like") : null, track.wouldPlay ? t("wouldPlay") : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <TakeBack
                variant="ghost"
                size="sm"
                action={takeBackLikesAction.bind(null, track.entryId)}
                label={t("takeBackLabel", { track: track.title ?? t("withheld") })}
                done={t("takenBack", { track: track.title ?? t("withheld") })}
                question={track.inPool && open ? undefined : t("takeBackQuestion")}
              >
                {t("takeBack")}
              </TakeBack>
            </>
          )}
        </List>
      </OwnList>
      <OwnList id="played" title={t("played")}>
        {played.length > 0 ? null : (
          <p className="text-sm text-muted-foreground">{t("nonePlayed")}</p>
        )}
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
        {!canClear ? null : (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">{t("clear.text")}</p>
            <TakeBack
              action={clearHistoryAction}
              done={t("clear.done")}
              question={t("clear.question")}
            >
              {t("clear.button")}
            </TakeBack>
          </div>
        )}
      </OwnList>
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
                <bdi>{track.title ?? t("withheld")}</bdi>
              )}
            </h3>
            {track.artist ? (
              <p className="text-sm wrap-anywhere text-muted-foreground">
                <bdi>{track.artist}</bdi>
              </p>
            ) : null}
            {track.inPool || track.title === null ? null : (
              <p className="text-sm text-muted-foreground">{t("over")}</p>
            )}
            {track.links.length > 0 ? (
              <div className="py-2">
                <OutNowLinks name={track.title ?? t("withheld")} links={track.links} />
              </div>
            ) : null}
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
