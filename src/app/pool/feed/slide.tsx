"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { startTransition, useRef, useState } from "react";
import { PlayButton } from "@/components/audio/play-button";
import { PixelIcon } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";
import { timeLeft } from "@/server/domain/pool";
import type { FeedTrack } from "@/server/services/pool-feed";
import { reactAction } from "../actions";
import { useDoing } from "../pool-visit";
import { Cover, CoverSquares, usePicture } from "./cover";
import styles from "./feed.module.css";
import { Rail } from "./rail";
import { ShortWave } from "./short-wave";
import { theSound } from "./the-sound";

/** Two taps this close together are a like, not a pause. */
const DOUBLE_TAP_MS = 280;

export interface SlideSound {
  playing: boolean;
  waiting: boolean;
  full: boolean;
  /** Nobody pressed Play in this tab yet. */
  silent: boolean;
  failed: boolean;
  /** The short was heard to its end, so "Full track" asks to be pressed. */
  lapped: boolean;
}

const artistName = cn(styles.artist, "font-medium wrap-anywhere @3xl/feed:text-xl");

/** One track of the feed, filling the screen. */
export function Slide({
  track,
  headingId,
  place,
  over,
  sound,
  hint,
  listenerName,
  onHear,
  onArtist,
  onChat,
  onDownload,
  onMore,
  onNumbers,
}: {
  track: FeedTrack;
  headingId: string;
  /** Its place in the Top 10, where that is what the feed shows. */
  place: number | null;
  /** Its time in the pool is over. */
  over: boolean;
  sound: SlideSound;
  /** Says that there is more, to somebody who has not swiped yet. */
  hint: boolean;
  /** Over the cover while the full track plays, for whoever films the screen. */
  listenerName: string;
  onHear: (full: boolean) => void;
  onArtist: () => void;
  onChat: () => void;
  onDownload: () => void;
  onMore: () => void;
  onNumbers: () => void;
}) {
  const t = useTranslations("pool.feed");
  const tArtist = useTranslations("pool.artist");
  const tTrack = useTranslations("pool.track");
  const tChart = useTranslations("pool.chart");
  const tPlayer = useTranslations("player");
  const tGenres = useTranslations("genres");
  const [picture, setPicture] = usePicture();
  const [hearts, setHearts] = useState(0);
  const tap = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state, press, , notReached] = useDoing(
    "reaction",
    track.entryId,
    reactAction.bind(null, track.entryId),
    {
      ...track.marks,
      gone: false,
    },
  );
  const { playing, waiting, full, silent, failed, lapped } = sound;
  const running = playing || waiting;
  const left = timeLeft(track.msLeft);
  const { own, numbers } = track;

  const like = () => {
    if (own) return;
    setHearts((shown) => shown + 1);
    if (state.like) return;
    const form = new FormData();
    form.set("reaction", "like");
    startTransition(() => press(form));
  };
  const onTap = () => {
    if (over) return;
    if (tap.current !== null) {
      clearTimeout(tap.current);
      tap.current = null;
      return like();
    }
    const second = () => {
      tap.current = null;
    };
    if (!running) {
      theSound().play();
      // A quick second tap still likes it.
      tap.current = setTimeout(second, DOUBLE_TAP_MS);
      return;
    }
    tap.current = setTimeout(() => {
      second();
      // By now, somebody may hear the next track.
      if (theSound().state().entryId === track.entryId) theSound().pause();
    }, DOUBLE_TAP_MS);
  };

  return (
    <div className={styles.slide}>
      <CoverSquares picture={picture} />
      <div className={styles.art}>
        {/* The button below does the same for the keyboard and screen readers. */}
        <div
          aria-hidden
          onClick={onTap}
          className={cn(styles.cover, "border-2 border-foreground/20 select-none")}
        >
          <Cover
            src={track.hasArtwork ? `/pool/tracks/${track.entryId}/artwork` : null}
            onPicture={setPicture}
          />
          {place === null ? null : (
            <span className="absolute start-0 top-0 bg-primary px-3 py-2 font-pixel text-2xl leading-none text-primary-foreground">
              {place}
            </span>
          )}
          {full && !over && !own ? (
            <span className="absolute end-0 top-0 max-w-3/4 truncate bg-background/80 px-2 py-1 text-xs">
              {t("hear.for", { name: listenerName })}
            </span>
          ) : null}
          {running || over ? null : (
            <span className="absolute inset-0 grid place-content-center justify-items-center gap-4">
              <span
                className={cn(
                  styles.big,
                  "grid place-items-center bg-primary text-primary-foreground shadow-[0_5px_0_0_var(--primary-edge)]",
                )}
              >
                <PixelIcon name="play" className="size-2/5 translate-x-0.5" />
              </span>
              {silent ? (
                <span className={cn(styles.tap, "bg-background px-3 py-2 font-pixel text-sm")}>
                  <span className="pointer-coarse:hidden">{t("click")}</span>
                  <span className="hidden pointer-coarse:inline">{t("tap")}</span>
                </span>
              ) : null}
            </span>
          )}
          {hint ? (
            <span
              className={cn(
                styles.hint,
                styles.tap,
                "absolute inset-x-0 bottom-3.5 mx-auto flex w-fit items-center gap-2.5 bg-signal px-3.5 py-2.5 font-pixel text-sm whitespace-nowrap text-signal-foreground",
              )}
            >
              <PixelIcon name="up" />
              <span className="pointer-coarse:hidden">{t("scroll")}</span>
              <span className="hidden pointer-coarse:inline">{t("swipe")}</span>
            </span>
          ) : null}
          {hearts > 0 ? (
            <span key={hearts} className={cn(styles.heart, "text-primary")}>
              <PixelIcon name="heart" className="size-full" />
            </span>
          ) : null}
        </div>
      </div>
      <div className={cn(styles.info, "flex flex-col items-start gap-0.5 @3xl/feed:gap-2")}>
        {place === null ? null : <p className="sr-only">{tChart("place", { place })}</p>}
        <h2
          id={headingId}
          className={cn(
            styles.title,
            "font-pixel text-2xl leading-tight wrap-anywhere @3xl/feed:text-4xl @5xl/feed:text-5xl",
          )}
        >
          {track.title}
          {track.version ? <span className="text-muted-foreground"> {track.version}</span> : null}
        </h2>
        {track.artist && track.hasProfile ? (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={tArtist("open", { artist: track.artist })}
            onClick={onArtist}
            className="tap-room max-w-full text-start hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className={cn(artistName, "underline underline-offset-4")}>{track.artist}</span>
          </button>
        ) : track.artist ? (
          <p className={artistName}>{track.artist}</p>
        ) : null}
        <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground @3xl/feed:text-base">
          {track.bpm === null ? null : (
            <span className="text-foreground">{t("bpm", { bpm: track.bpm })}</span>
          )}
          {track.musicalKey === null ? null : (
            <span className="text-foreground">{track.musicalKey}</span>
          )}
          <span>{tTrack(track.released ? "released" : "unreleased")}</span>
          <span className={left.unit === "days" ? undefined : "text-signal"}>
            {tTrack(`left.${left.unit}`, { count: left.count })}
          </span>
        </p>
        <p className="flex min-h-9 flex-wrap items-center gap-x-2 font-pixel text-sm">
          <span className="flex min-w-0 items-center gap-2">
            <PixelIcon name={numbers === null ? "disc" : "headphones"} className="text-signal" />
            <span>
              {numbers === null ? t("few") : t("listeners", { count: numbers.listeners })}
            </span>
          </span>
          {own ? (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={onNumbers}
              className="tap-room underline underline-offset-4 hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {t("allNumbers")}
            </button>
          ) : null}
        </p>
        <ul className={cn(styles.optional, "flex flex-wrap gap-x-4 text-sm text-muted-foreground")}>
          {track.genres.map((genre) => (
            <li key={genre}>
              <Link
                href={`/pool?genre=${genre}`}
                className="inline-flex min-h-8 items-center underline decoration-foreground/30 underline-offset-4 hover:text-primary-ink pointer-coarse:min-h-11"
              >
                {tGenres(genre)}
              </Link>
            </li>
          ))}
        </ul>
        {/* There from the start, so that a screen reader hears it change. */}
        <p role="status" className="text-sm empty:hidden">
          {over
            ? tTrack("over")
            : notReached
              ? t("pressFailed")
              : state.gone
                ? t("gone")
                : failed
                  ? t("noSound")
                  : null}
        </p>
      </div>
      <Rail
        track={track}
        state={state}
        press={press}
        onChat={onChat}
        onDownload={onDownload}
        onMore={onMore}
      />
      <div className={styles.wave}>
        {over ? null : (
          <>
            <PlayButton
              label={tPlayer(running ? "pause" : "play", { track: track.title })}
              playing={running}
              onClick={() => theSound().toggle()}
            />
            <ShortWave track={track} full={full} playing={playing} />
            <div className={styles.hearing}>
              {full ? (
                <button
                  type="button"
                  aria-label={t("hear.fromStart")}
                  title={t("hear.fromStart")}
                  onClick={() => theSound().seek(0)}
                  className="grid size-11 place-items-center border border-foreground/20 bg-background/80 hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <PixelIcon name="toStart" />
                </button>
              ) : null}
              <div
                role="group"
                aria-label={t("hear.label")}
                className="flex border border-foreground/20 bg-background/80 font-pixel text-sm"
              >
                {[false, true].map((whole) => (
                  <button
                    key={String(whole)}
                    type="button"
                    aria-pressed={full === whole}
                    onClick={() => onHear(whole)}
                    className={cn(
                      "min-h-11 px-2.5 whitespace-nowrap min-[22.5rem]:px-3 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                      full === whole
                        ? "bg-foreground text-background"
                        : whole && lapped
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t(whole ? "hear.full" : "hear.short")}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
