"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { DeviceTime } from "@/components/device-time";
import { AnswerButton } from "@/components/listen/answer-button";
import { ListenTracker } from "@/components/listen/listen-tracker";
import { TrackPlayer, type PlayerControls } from "@/components/listen/listening-player";
import { useBeacons } from "@/components/listen/use-beacons";
import { PixelIcon } from "@/components/pixel/icons";
import { SmallCover } from "@/components/pool/small-cover";
import { buttonVariants } from "@/components/ui/button";
import { useServerAction } from "@/components/use-server-action";
import { cn } from "@/lib/utils";
import type { SentPlay, SentPromo } from "@/server/services/sent-to-you-list";
import { rateSentPromoAction, type RatingState } from "./actions";

const RATINGS = ["1", "2", "3", "4", "5"] as const;
const FOCUS = "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";
/** Above the bar with the player, which would cover what the keyboard moves to. */
const CLEAR_OF_BAR = "scroll-mb-72";

export type SentRow = SentPromo & { daysLeft: number };

const nameOf = ({ title, version }: Pick<SentPromo, "title" | "version">) =>
  version ? `${title} (${version})` : title;
/** The listening page itself: words, download, questions and the opt-out. */
const pageOf = ({ key }: Pick<SentPromo, "key">) => `/l/${key}`;

/**
 * The promos sent to this account, played where they are. A press on a cover
 * starts the sound in the same moment, because phones let only a press do
 * that; so everything the player needs came with the page.
 */
export function SentList({ promos }: { promos: SentRow[] }) {
  const t = useTranslations("pool.sent");
  /** Kept as it was when it was pressed: a list that loads again must not stop the music. */
  const [chosen, setChosen] = useState<{ promo: SentRow; play: SentPlay } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const controls = useRef<PlayerControls>(null);
  // Next.js keeps the page when they go on. Nothing may play on without its bar.
  useEffect(
    () => () => {
      setChosen(null);
      setIsPlaying(false);
    },
    [],
  );
  // The artist switched it off meanwhile.
  const current = promos.some(({ key }) => key === chosen?.promo.key) ? chosen : null;

  const press = (promo: SentRow, play: SentPlay) => {
    if (current?.promo.key === promo.key) {
      if (isPlaying) controls.current?.pause();
      else controls.current?.play();
      return;
    }
    flushSync(() => {
      setChosen({ promo, play });
      setIsPlaying(false);
    });
    controls.current?.play();
  };

  return (
    <>
      <ul aria-label={t("list")} className="flex flex-col divide-y border-y">
        {promos.map((promo) => {
          const { play } = promo;
          const plays = isPlaying && current?.promo.key === promo.key;
          const name = nameOf(promo);
          return (
            <li key={promo.key} className="relative flex min-w-0 gap-3 py-4">
              {play ? (
                <button
                  type="button"
                  onClick={() => press(promo, play)}
                  aria-label={t(plays ? "pause" : "play", { track: name })}
                  className={cn("relative size-16 shrink-0", CLEAR_OF_BAR, FOCUS)}
                >
                  <SmallCover src={promo.artworkSrc} />
                  <span className="absolute end-0 bottom-0 grid size-7 place-items-center bg-primary text-primary-foreground">
                    <PixelIcon name={plays ? "pause" : "play"} className="size-4" />
                  </span>
                </button>
              ) : (
                <SmallCover src={promo.artworkSrc} />
              )}
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                <h2 className="font-medium wrap-anywhere">
                  {promo.isNew && current?.promo.key !== promo.key ? (
                    <span
                      role="img"
                      aria-label={t("new")}
                      className="me-2 inline-block size-2.5 bg-signal"
                    />
                  ) : null}
                  <a
                    href={pageOf(promo)}
                    className={cn(
                      "underline-offset-4 hover:text-primary-ink hover:underline",
                      CLEAR_OF_BAR,
                      FOCUS,
                      // Nothing plays from the list, so the cover opens the page as well.
                      play ? null : "after:absolute after:start-0 after:top-4 after:size-16",
                    )}
                  >
                    <bdi>{name}</bdi>
                  </a>
                </h2>
                {promo.artist ? (
                  <p className="text-sm wrap-anywhere text-muted-foreground">
                    <bdi>{promo.artist}</bdi>
                  </p>
                ) : null}
                <Facts promo={promo} />
              </div>
            </li>
          );
        })}
      </ul>
      {current ? (
        <PlayingBar
          key={current.promo.key}
          {...current}
          controls={controls}
          onPlayingChange={setIsPlaying}
        />
      ) : null}
    </>
  );
}

function Facts({ promo }: { promo: SentRow }) {
  const t = useTranslations("pool.sent");
  const status =
    promo.rating !== null
      ? t("said", { rating: promo.rating })
      : promo.isOut
        ? t("out")
        : promo.played
          ? t("heard")
          : null;
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <DeviceTime at={promo.sentAt} dayOnly />
      <span>{t("left", { days: promo.daysLeft })}</span>
      {promo.isRelease ? <span>{t("release")}</span> : null}
      {status ? <span className="text-success">{status}</span> : null}
    </p>
  );
}

/** The player and the one-tap answer, above the phones' tab bar for as long as a promo is open. */
function PlayingBar({
  promo,
  play,
  controls,
  onPlayingChange,
}: {
  promo: SentRow;
  play: SentPlay;
  controls: Ref<PlayerControls>;
  onPlayingChange: (playing: boolean) => void;
}) {
  const t = useTranslations("pool.sent");
  const tracker = useBeacons(pageOf(promo), () => new ListenTracker(play.sessionId));
  const name = nameOf(promo);
  return (
    <section
      aria-label={t("playing")}
      className="sticky bottom-[calc(var(--tab-bar)+0.5rem)] z-10 flex flex-col gap-3 pixel-box border border-primary-ink bg-card p-4"
    >
      <p className="wrap-anywhere">
        <bdi className="font-medium">{name}</bdi>
        {promo.artist ? (
          <span className="block text-sm text-muted-foreground">
            <bdi>{promo.artist}</bdi>
          </span>
        ) : null}
      </p>
      <TrackPlayer
        player={play.player}
        tracker={tracker}
        trackName={name}
        artist={promo.artist}
        artworkUrl={promo.artworkSrc}
        highlight={null}
        size="compact"
        controls={controls}
        onPlayingChange={onPlayingChange}
      />
      {promo.isOwn ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{t("own")}</p>
          <a href={pageOf(promo)} className={buttonVariants({ variant: "outline" })}>
            {t("open")}
          </a>
        </div>
      ) : (
        <Rating promo={promo} sessionId={play.sessionId} />
      )}
    </section>
  );
}

function Rating({ promo, sessionId }: { promo: SentRow; sessionId: string }) {
  const t = useTranslations("pool.sent");
  const [state, action, pending, notReached] = useServerAction<RatingState>(rateSentPromoAction, {
    status: "idle",
    rating: promo.rating,
  });
  const { artist } = promo;
  const rating = state.rating;
  const answered = state.status !== "error" && rating !== null && !notReached;
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="key" value={promo.key} />
      <input type="hidden" name="sid" value={sessionId} />
      <p id="sent-rating" role="status" className="text-sm wrap-anywhere">
        {state.status === "error" ? (
          <span className="text-destructive">{t("gone")}</span>
        ) : answered ? (
          artist ? (
            t("thanks", { artist, rating })
          ) : (
            t("thanksNoName", { rating })
          )
        ) : artist ? (
          t("ask", { artist })
        ) : (
          t("askNoName")
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-labelledby="sent-rating" className="flex flex-wrap gap-1.5">
          {RATINGS.map((value) => (
            <AnswerButton
              key={value}
              name="rating"
              value={value}
              label={value}
              ariaLabel={t("rating", { value })}
              chosen={rating === Number(value)}
              compact
              disabled={pending}
            />
          ))}
        </div>
        <a
          href={`${pageOf(promo)}#feedback-heading`}
          className={buttonVariants({ variant: "ghost" })}
        >
          {t("comment")}
        </a>
      </div>
    </form>
  );
}
