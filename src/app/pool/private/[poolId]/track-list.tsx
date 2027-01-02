"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { ReleaseTracker } from "@/components/listen/listen-tracker";
import {
  TrackPlayer,
  type Player,
  type PlayerControls,
} from "@/components/listen/listening-player";
import { useBeacons } from "@/components/listen/use-beacons";
import { PixelIcon } from "@/components/pixel/icons";
import { ChatSheet } from "@/components/pool/chat-sheet";
import { SmallCover } from "@/components/pool/small-cover";
import { askServer } from "@/components/press-notice";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DownloadOffer } from "@/server/domain/pool-download";
import { TakeBack } from "../../own-list";
import { likeTrackAction, takeTrackOutAction } from "../track-actions";
import { DownloadButton } from "./download-button";

const FOCUS = "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";
/** Above the bar with the player, which would cover what the keyboard moves to. */
const CLEAR_OF_BAR = "scroll-mb-60";
/** Names in one line; the others are a number. */
const NAMES_SHOWN = 4;

export interface PoolRow {
  /** The track's place in this pool. */
  placeId: string;
  name: string;
  artist: string | null;
  bpm: number | null;
  /** Key, genre and length, as far as they are known. */
  about: (string | null)[];
  artworkSrc: string | null;
  player: Extract<Player, { kind: "audio" }>;
  /** Only for the artist of the track: its own page, and how many people played it. */
  own: { id: string; listeners: number } | null;
  canTakeOut: boolean;
  /** It came in since their last visit. */
  isNew: boolean;
  /** Its artist can be written to from here. */
  takesMessages: boolean;
  /** The file they may have. Null while they may only listen. */
  download: DownloadOffer | null;
  likedByYou: boolean;
  likedBy: string[];
}

/**
 * The tracks of a private pool, played where they are, one after the other. A
 * press on a cover starts the sound in the same moment, because phones let only
 * a press do that; the next ones go on in the same player.
 */
export function TrackList({
  poolId,
  sessionId,
  listenerName,
  rows,
}: {
  poolId: string;
  sessionId: string;
  /** What artists read when this person downloads. */
  listenerName: string;
  rows: PoolRow[];
}) {
  const t = useTranslations("pool.private.track");
  const tracker = useBeacons("/pool/private", () => new ReleaseTracker(sessionId));
  const [chosen, setChosen] = useState<PoolRow | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const controls = useRef<PlayerControls>(null);
  /** Whose artist they write to. It stays while the sheet closes, so that its words do not go first. */
  const [writing, setWriting] = useState<{ placeId: string; isOpen: boolean } | null>(null);
  // Next.js keeps the page when they go on. Nothing may play on without its bar.
  useEffect(
    () => () => {
      setChosen(null);
      setIsPlaying(false);
    },
    [],
  );
  // Gone when somebody took it out, or when its file is another one now.
  const index = rows.findIndex(
    ({ placeId, player }) => placeId === chosen?.placeId && player.src === chosen.player.src,
  );
  const current = rows[index];

  const start = (row: PoolRow) => {
    // Its player goes on with the next track without saying that this one stopped.
    if (current) tracker.track(current.placeId).pause();
    flushSync(() => {
      setChosen(row);
      setIsPlaying(false);
    });
    controls.current?.play();
  };
  const press = (row: PoolRow) => {
    if (row !== current) start(row);
    else if (isPlaying) controls.current?.pause();
    else controls.current?.play();
  };
  const next = current && rows[index + 1];
  const previous = rows[index - 1];

  return (
    <>
      <ul aria-label={t("list")} className="flex flex-col divide-y border-y">
        {rows.map((row) => (
          <Row
            key={row.placeId}
            poolId={poolId}
            listenerName={listenerName}
            row={row}
            isCurrent={row === current}
            isPlaying={isPlaying && row === current}
            onPress={() => press(row)}
            onWrite={() => setWriting({ placeId: row.placeId, isOpen: true })}
          />
        ))}
      </ul>
      {writing ? (
        <ChatSheet
          placeId={writing.placeId}
          open={writing.isOpen}
          onOpenChange={(isOpen) => setWriting({ ...writing, isOpen })}
        />
      ) : null}
      {current ? (
        <section
          aria-label={t("playing")}
          className="sticky bottom-[calc(var(--tab-bar)+0.5rem)] z-10 flex flex-col gap-3 pixel-box border border-primary-ink bg-card p-4"
        >
          <p className="wrap-anywhere">
            <bdi className="font-medium">{current.name}</bdi>
            {current.artist ? (
              <span className="block text-sm text-muted-foreground">
                <bdi>{current.artist}</bdi>
              </span>
            ) : null}
          </p>
          <TrackPlayer
            player={current.player}
            tracker={tracker.track(current.placeId)}
            trackName={current.name}
            artist={current.artist}
            artworkUrl={current.artworkSrc}
            highlight={null}
            size="compact"
            controls={controls}
            onPlayingChange={setIsPlaying}
            onEnded={next ? () => start(next) : undefined}
            onPreviousTrack={previous ? () => start(previous) : null}
            onNextTrack={next ? () => start(next) : null}
          />
        </section>
      ) : null}
    </>
  );
}

function Row({
  poolId,
  listenerName,
  row,
  isCurrent,
  isPlaying,
  onPress,
  onWrite,
}: {
  poolId: string;
  listenerName: string;
  row: PoolRow;
  isCurrent: boolean;
  isPlaying: boolean;
  onPress: () => void;
  onWrite: () => void;
}) {
  const t = useTranslations("pool.private.track");
  const { placeId, name, artist, bpm, about, artworkSrc, own, canTakeOut, isNew } = row;
  const { takesMessages, download } = row;
  const facts = [bpm === null ? null : t("bpm", { bpm }), ...about].filter((fact) => fact !== null);
  return (
    <li aria-current={isCurrent ? "true" : undefined} className="flex flex-col gap-2 py-4">
      {/* The press reaches over the words beside the cover as well. */}
      <div className="relative flex min-w-0 gap-3">
        <button
          type="button"
          onClick={onPress}
          aria-label={t(isPlaying ? "pause" : "play", { track: name })}
          className={cn("size-16 shrink-0 after:absolute after:inset-0", CLEAR_OF_BAR, FOCUS)}
        >
          <span className="relative block">
            <SmallCover src={artworkSrc} />
            <span className="absolute end-0 bottom-0 grid size-7 place-items-center bg-primary text-primary-foreground">
              <PixelIcon name={isPlaying ? "pause" : "play"} className="size-4" />
            </span>
          </span>
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className={cn("font-medium wrap-anywhere", isCurrent && "text-primary-ink")}>
            {isNew ? (
              <span
                role="img"
                aria-label={t("new")}
                className="me-2 inline-block size-2.5 bg-signal"
              />
            ) : null}
            <bdi>{name}</bdi>
          </h3>
          {artist ? (
            <p className="text-sm wrap-anywhere text-muted-foreground">
              <bdi>{artist}</bdi>
            </p>
          ) : null}
          {facts.length > 0 ? (
            <p className="text-sm wrap-anywhere text-muted-foreground">
              <bdi>{facts.join(" · ")}</bdi>
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Likes row={row} />
        {takesMessages ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("writeLabel", { track: name })}
            onClick={onWrite}
            className={CLEAR_OF_BAR}
          >
            <PixelIcon name="chat" className="size-4" />
            {t("write")}
          </Button>
        ) : null}
        {download ? (
          <DownloadButton
            placeId={placeId}
            title={name}
            offer={download}
            listenerName={listenerName}
            className={CLEAR_OF_BAR}
          />
        ) : null}
        {own ? (
          <Link
            href={`/tracks/${own.id}#private-pools`}
            className={cn("tap-room text-sm underline underline-offset-4", CLEAR_OF_BAR, FOCUS)}
          >
            {t("listeners", { count: own.listeners })}
          </Link>
        ) : null}
        {canTakeOut ? (
          <TakeBack
            variant="ghost"
            size="sm"
            action={() => takeTrackOutAction(poolId, placeId)}
            label={t("takeOutLabel", { track: name })}
            done={t("isOut", { track: name })}
            question={t("takeOutQuestion", { track: name })}
          >
            {t("takeOut")}
          </TakeBack>
        ) : null}
      </div>
    </li>
  );
}

/** Who likes it, by name, which everybody in the pool sees; and the button for a track of somebody else. */
function Likes({ row: { placeId, name, own, likedBy, likedByYou } }: { row: PoolRow }) {
  const t = useTranslations("pool.private.track");
  const format = useFormatter();
  const [isLiked, setIsLiked] = useOptimistic(likedByYou);
  const [hasFailed, setHasFailed] = useState(false);
  const [, startTransition] = useTransition();
  const press = () =>
    startTransition(async () => {
      setIsLiked(!isLiked);
      const result = await askServer(() => likeTrackAction(placeId, !isLiked));
      setHasFailed(result.reached && !result.answer);
    });
  const everybody = [...(isLiked ? [t("you")] : []), ...likedBy];
  const names = everybody.slice(0, NAMES_SHOWN);
  const more = everybody.length - names.length;
  if (more > 0) names.push(t("more", { count: more }));
  return (
    <>
      {own ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={isLiked}
          aria-label={t("likeLabel", { track: name })}
          onClick={press}
          className={cn(CLEAR_OF_BAR, isLiked && "text-primary-ink")}
        >
          <PixelIcon name={isLiked ? "heart" : "heartLine"} className="size-4" />
          {t("like")}
        </Button>
      )}
      {/* Without words it takes no room, and a screen reader still knows it. */}
      <p
        role="status"
        className="min-w-0 text-sm wrap-anywhere text-muted-foreground empty:absolute"
      >
        {hasFailed
          ? t("likeFailed")
          : names.length > 0
            ? t("likedBy", { names: format.list(names) })
            : null}
      </p>
    </>
  );
}
