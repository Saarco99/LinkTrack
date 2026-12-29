import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ReportForm } from "@/components/pool/report-form";
import { DeviceTime } from "@/components/device-time";
import { Disclosure } from "@/components/disclosure";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { signListenSession } from "@/server/crypto/listening";
import type { Genre } from "@/server/domain/genres";
import { POOL_ORDERS, timeLeft, type PoolOrder } from "@/server/domain/pool";
import { listPool, listPoolGenres } from "@/server/services/pool";
import { openReportsOf } from "@/server/services/pool-reports";
import { marksOf } from "@/server/services/pool-results";
import { contactAction, reactAction, reportTrackAction, writeToArtistAction } from "./actions";
import { PoolTrackPlayer } from "./pool-track";
import { PoolVisit } from "./pool-visit";
import { Reactions } from "./reactions";
import { WriteToArtist } from "./write-to-artist";

export interface PoolView {
  genre: Genre | null;
  order: PoolOrder;
  page: number;
  /** One track, from the listener's own list. */
  track: string | null;
}

function addressOf({ genre, order, page }: Omit<PoolView, "track">): string {
  const query = new URLSearchParams();
  if (genre) query.set("genre", genre);
  if (order !== "new") query.set("order", order);
  if (page > 1) query.set("page", String(page));
  return query.size > 0 ? `/pool?${query}` : "/pool";
}

const CHART_RULES = ["points", "days", "out", "equal", "plan"] as const;

const CHOICE =
  "inline-flex min-h-11 items-center gap-1.5 pixel-box border px-3 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";
const choice = (chosen: boolean) =>
  cn(CHOICE, chosen ? "bg-signal/15 text-signal" : "text-muted-foreground hover:text-foreground");

async function AllTracks() {
  const t = await getTranslations("pool.mine");
  return (
    <Link href="/pool" className={cn(buttonVariants({ variant: "outline" }), "self-start")}>
      {t("allTracks")}
    </Link>
  );
}

/** What is in the pool now, by genre. Only for a listener whom the page checked. */
export async function PoolTracks({ view, userId }: { view: PoolView; userId: string }) {
  const [t, tGenres, { tracks, hasMore, workedOutAt }, genres] = await Promise.all([
    getTranslations("pool"),
    getTranslations("genres"),
    listPool({ ...view, entryId: view.track }),
    listPoolGenres(),
  ]);
  if (genres.length === 0) return <p className="max-w-xl text-muted-foreground">{t("empty")}</p>;
  if (view.track && tracks.length === 0) {
    return (
      <>
        <p>{t("mine.left")}</p>
        <AllTracks />
      </>
    );
  }
  const top = view.order === "top";
  // Before the marks are read: an answer that is older than this is in them.
  const now = new Date();
  const entryIds = tracks.map((track) => track.entryId);
  const [reported, marks] = await Promise.all([
    openReportsOf(userId, entryIds),
    marksOf(userId, entryIds),
  ]);
  return (
    <PoolVisit
      sessionId={signListenSession(userId, now)}
      day={now.toISOString().slice(0, 10)}
      asOf={now.getTime()}
    >
      {view.track ? <AllTracks /> : null}
      <nav aria-label={t("browse.genres")} hidden={view.track !== null}>
        <ul className="flex flex-wrap gap-2">
          {[{ genre: null, tracks: null }, ...genres].map((one) => (
            <li key={one.genre ?? "all"}>
              <Link
                href={addressOf({ ...view, genre: one.genre, page: 1 })}
                aria-current={view.genre === one.genre ? "page" : undefined}
                className={choice(view.genre === one.genre)}
              >
                {one.genre ? tGenres(one.genre) : t("browse.all")}
                {one.tracks === null ? null : <span className="text-xs">{one.tracks}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <nav aria-label={t("browse.order")} hidden={view.track !== null}>
        <ul className="flex flex-wrap gap-2">
          {POOL_ORDERS.map((order) => (
            <li key={order}>
              <Link
                href={addressOf({ ...view, order, page: 1 })}
                aria-current={view.order === order ? "page" : undefined}
                className={choice(view.order === order)}
              >
                {t(`browse.${order}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {tracks.length === 0 ? (
        <p className="text-muted-foreground">{t(top ? "chart.none" : "browse.none")}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {tracks.map((track, at) => {
            const left = timeLeft(track.msLeft);
            const mark = marks.get(track.entryId);
            return (
              <li key={track.entryId} className="flex flex-col gap-3 pixel-box border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    {top ? (
                      <p className="font-pixel text-sm text-signal">
                        {t("chart.place", { place: at + 1 })}
                      </p>
                    ) : null}
                    <h2 className="font-pixel text-lg wrap-anywhere">
                      {track.title}
                      {track.version ? (
                        <span className="text-muted-foreground"> · {track.version}</span>
                      ) : null}
                    </h2>
                    {track.artist ? (
                      <p className="text-sm wrap-anywhere text-muted-foreground">{track.artist}</p>
                    ) : null}
                  </div>
                  <Badge variant="outline">
                    {t(track.released ? "track.released" : "track.unreleased")}
                  </Badge>
                </div>
                <PoolTrackPlayer track={track} />
                <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{track.genres.map((genre) => tGenres(genre)).join(" · ")}</span>
                  <span className={left.unit === "days" ? undefined : "text-signal"}>
                    {t(`track.left.${left.unit}`, { count: left.count })}
                  </span>
                </p>
                {!mark ? null : mark.own ? (
                  <p className="text-sm text-muted-foreground">{t("track.own")}</p>
                ) : (
                  <>
                    <Reactions
                      entryId={track.entryId}
                      action={reactAction.bind(null, track.entryId)}
                      initial={{ like: mark.like, wouldPlay: mark.wouldPlay }}
                      title={track.title}
                    />
                    <WriteToArtist
                      entryId={track.entryId}
                      writeAction={writeToArtistAction.bind(null, track.entryId)}
                      contactAction={contactAction.bind(null, track.entryId)}
                      title={track.title}
                      initial={mark}
                    />
                    <ReportForm
                      action={reportTrackAction.bind(null, track.entryId)}
                      title={track.title}
                      reported={reported.has(track.entryId)}
                    />
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {top ? (
        <>
          {workedOutAt ? (
            <p className="text-sm text-muted-foreground">
              {t.rich("chart.workedOut", { date: () => <DeviceTime at={workedOutAt} /> })}
            </p>
          ) : null}
          <Disclosure heading={<h2 className="font-pixel text-base">{t("chart.how")}</h2>}>
            <ul className="flex max-w-xl list-disc flex-col gap-2 ps-5 text-sm">
              {CHART_RULES.map((rule) => (
                <li key={rule}>{t(`chart.rules.${rule}`)}</li>
              ))}
            </ul>
          </Disclosure>
        </>
      ) : null}
      {!top && (view.page > 1 || hasMore) ? (
        <nav aria-label={t("browse.pages")} className="flex flex-wrap gap-3">
          {view.page > 1 ? (
            <Link
              href={addressOf({ ...view, page: view.page - 1 })}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("browse.previous")}
            </Link>
          ) : null}
          {hasMore ? (
            <Link
              href={addressOf({ ...view, page: view.page + 1 })}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("browse.next")}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </PoolVisit>
  );
}
