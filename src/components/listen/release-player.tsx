"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { PreparingRefresh } from "@/components/audio/preparing-refresh";
import { PixelIcon } from "@/components/pixel/icons";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ArtworkImage } from "./artwork-image";
import { ReleaseTracker } from "./listen-tracker";
import { useListenVisit } from "./listen-visit";
import { TrackPlayer, type Player, type PlayerControls } from "./listening-player";
import { useBeacons } from "./use-beacons";
import type { OutNowButton } from "./out-now";
import { OutNowLinks } from "./out-now-links";
import { keptPlayer } from "./use-opened-player";
import { WillPlay, type WillPlayState } from "./will-play";

export interface ReleasePlayerTrack {
  id: string;
  /** The title, with the version. */
  name: string;
  /** Only where it differs from the name at the top of the page. */
  artist: string | null;
  /** BPM, key and genre in one line. */
  details: string;
  /** The length as m:ss, when it is known. */
  length: string | null;
  artworkSrc: string | null;
  player: Player;
  highlight: { seconds: number; label: string } | null;
  willPlay: "yes" | "maybe" | "no" | null;
  /** Downloads are on, unlocked, and this track has a file. */
  canDownload: boolean;
  /** What the person gets, such as "WAV"; null when it is not known. */
  downloadFormat: string | null;
  /**
   * The public links of a track that is out (release day), shown instead of
   * its player, answer and download; empty for a track that is not out.
   */
  storeLinks: readonly OutNowButton[];
}

const isPlayable = (player: Player) => player.kind === "audio" || player.kind === "soundcloud";

/**
 * A release: one player for the chosen track, and the list of all of them.
 * When a track ends, the next one that has sound starts. Each track counts
 * its own listening (ReleaseTracker).
 */
export function ReleasePlayer({
  basePath,
  artistName,
  tracks,
  willPlayAction,
  disabled,
}: {
  /** The page's own address, `/l/{token}`. */
  basePath: string;
  /** The name at the top of the page. */
  artistName: string | null;
  tracks: readonly ReleasePlayerTrack[];
  willPlayAction: (state: WillPlayState, formData: FormData) => Promise<WillPlayState>;
  /** The artist is previewing the page. */
  disabled: boolean;
}) {
  const t = useTranslations("listen.release");
  const playerT = useTranslations("listen.player");
  const visit = useListenVisit();
  const tracker = useBeacons(basePath, () => new ReleaseTracker(visit));
  // Sending feedback renders the page again with a new visit in the audio
  // addresses. The players keep theirs, so the music does not start over; only
  // a track that had nothing to play yet takes the player that came since.
  const [players, setPlayers] = useState(
    () => new Map(tracks.map((track) => [track.id, track.player])),
  );
  const [currentId, setCurrentId] = useState(
    () => (tracks.find((track) => isPlayable(track.player)) ?? tracks[0])?.id,
  );
  const settled = tracks.filter(
    (track) => players.get(track.id)?.kind === "preparing" && track.player.kind !== "preparing",
  );
  if (settled.length > 0) {
    const next = new Map(players);
    for (const track of settled) next.set(track.id, track.player);
    setPlayers(next);
    const firstPlayable = settled.find((track) => isPlayable(track.player));
    const current = currentId === undefined ? undefined : next.get(currentId);
    if (firstPlayable && !(current && isPlayable(current))) setCurrentId(firstPlayable.id);
  }
  const playerOf = (track: ReleasePlayerTrack) =>
    keptPlayer(players.get(track.id) ?? track.player, track.player);
  const [isPlaying, setIsPlaying] = useState(false);
  // Goes up each time a track is started from the list or by the one before it.
  const [starts, setStarts] = useState(0);
  const controls = useRef<PlayerControls>(null);

  useEffect(() => {
    if (starts > 0) controls.current?.play();
  }, [starts]);

  const currentIndex = Math.max(
    0,
    tracks.findIndex((track) => track.id === currentId),
  );
  const current = tracks[currentIndex];
  if (!current) return null;

  const start = (track: ReleasePlayerTrack) => {
    if (track.id !== current.id) {
      // Its player leaves without saying that it stopped.
      tracker.track(current.id).pause();
      setIsPlaying(false);
      setCurrentId(track.id);
    }
    setStarts((count) => count + 1);
  };
  const startNext = () => {
    const next = tracks.slice(currentIndex + 1).find((track) => isPlayable(playerOf(track)));
    if (next) start(next);
  };
  const previousTrack = tracks
    .slice(0, currentIndex)
    .findLast((track) => isPlayable(playerOf(track)));
  const nextTrack = tracks.slice(currentIndex + 1).find((track) => isPlayable(playerOf(track)));
  const player = playerOf(current);
  // With nothing to play (every track out, or no sound yet), the top player
  // would only say the audio is missing; the list says why for each track.
  // Plays used up is said once here, since the list has no line for it.
  const anyPlayable = tracks.some((track) => isPlayable(playerOf(track)));
  const usedUp = tracks.some((track) => playerOf(track).kind === "used_up");

  return (
    <div className="flex flex-col gap-5">
      <PreparingRefresh active={tracks.some((track) => playerOf(track).kind === "preparing")} />
      {anyPlayable ? (
        <div className="flex flex-col gap-3">
          <p className="font-pixel text-lg" aria-live="polite">
            <span className="text-muted-foreground">{currentIndex + 1}. </span>
            {current.name}
          </p>
          <TrackPlayer
            // Uploaded and Dropbox tracks share one player; SoundCloud's is a frame per track.
            key={player.kind === "soundcloud" ? current.id : player.kind}
            player={player}
            tracker={tracker.track(current.id)}
            trackName={current.name}
            highlight={current.highlight}
            controls={controls}
            onPlayingChange={setIsPlaying}
            onEnded={startNext}
            artist={current.artist ?? artistName}
            artworkUrl={current.artworkSrc}
            onPreviousTrack={previousTrack ? () => start(previousTrack) : null}
            onNextTrack={nextTrack ? () => start(nextTrack) : null}
          />
        </div>
      ) : usedUp ? (
        <p className="text-sm text-muted-foreground">{playerT("usedUp")}</p>
      ) : null}
      <ol aria-label={t("trackList")} className="flex flex-col divide-y divide-border border-t">
        {tracks.map((track, index) => {
          const isCurrent = track.id === current.id;
          const active = isCurrent && isPlaying;
          return (
            <li
              key={track.id}
              aria-current={isCurrent ? "true" : undefined}
              className="flex flex-col gap-3 py-4"
            >
              <div className="flex items-center gap-3">
                {isPlayable(playerOf(track)) ? (
                  <button
                    type="button"
                    aria-label={t(active ? "pause" : "play", { track: track.name })}
                    onClick={() => (active ? controls.current?.pause() : start(track))}
                    className={cn(
                      "grid size-11 shrink-0 place-items-center border pixel-box outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      isCurrent ? "border-primary-ink text-primary-ink" : "hover:bg-muted",
                    )}
                  >
                    <PixelIcon name={active ? "pause" : "play"} className="size-4" />
                  </button>
                ) : null}
                {track.artworkSrc ? <ArtworkImage src={track.artworkSrc} alt="" size="sm" /> : null}
                <div className="flex min-w-0 flex-1 flex-col">
                  <p className={cn("font-medium break-words", isCurrent && "text-primary-ink")}>
                    <span className="text-muted-foreground">{index + 1}. </span>
                    {track.name}
                  </p>
                  {track.artist ? <p className="text-sm">{track.artist}</p> : null}
                  {track.details ? (
                    <p className="text-sm text-muted-foreground">{track.details}</p>
                  ) : null}
                  {playerOf(track).kind === "none" && track.storeLinks.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("noAudio")}</p>
                  ) : null}
                  {playerOf(track).kind === "preparing" ? (
                    <p className="text-sm text-muted-foreground">{playerT("preparing")}</p>
                  ) : null}
                </div>
                {track.length ? (
                  <span className="shrink-0 font-pixel text-sm text-muted-foreground tabular-nums">
                    {track.length}
                  </span>
                ) : null}
              </div>
              {track.storeLinks.length > 0 ? (
                <OutNowLinks name={track.name} links={track.storeLinks} />
              ) : (
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <WillPlay
                    action={willPlayAction}
                    initial={track.willPlay}
                    disabled={disabled}
                    track={{ id: track.id, name: track.name }}
                  />
                  {track.canDownload ? (
                    <div className="flex items-center gap-3">
                      {track.downloadFormat ? (
                        <span className="text-xs text-muted-foreground">
                          {t("downloadFormat", { format: track.downloadFormat })}
                        </span>
                      ) : null}
                      <a
                        href={`${basePath}/download?${new URLSearchParams({ track: track.id, s: visit })}`}
                        aria-label={t("download", { track: track.name })}
                        className={buttonVariants({ variant: "outline" })}
                      >
                        {t("downloadShort")}
                      </a>
                    </div>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
