"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { PreparingRefresh } from "@/components/audio/preparing-refresh";
import { CatalogTrackRow, type CatalogTrackFace } from "./catalog-track-row";
import { ReleaseTracker } from "./listen-tracker";
import { useListenVisit } from "./listen-visit";
import { TrackPlayer, type PlayerControls } from "./listening-player";
import { useBeacons } from "./use-beacons";
import { OnePlaying } from "./one-playing";
import { OutNowLinks } from "./out-now-links";
import type { ReleasePlayerTrack } from "./release-player";
import { useOpenedPlayer } from "./use-opened-player";
import type { WillPlayState } from "./will-play";

/** A catalog track: its row, plus the release player's sound and store links. */
export type CatalogTrackItem = CatalogTrackFace &
  Pick<ReleasePlayerTrack, "player" | "highlight" | "storeLinks">;

type WillPlayAction = (state: WillPlayState, formData: FormData) => Promise<WillPlayState>;

/**
 * A catalog: every track with its own whole player, one playing at a time.
 * Each track counts its own listening (ReleaseTracker), as on a release.
 */
export function CatalogPlayers({
  basePath,
  artistName,
  tracks,
  willPlayAction,
  disabled,
}: {
  /** The page's own address, `/c/{token}`. */
  basePath: string;
  /** The name at the top of the page. */
  artistName: string | null;
  tracks: readonly CatalogTrackItem[];
  willPlayAction: WillPlayAction;
  /** The artist is previewing the page. */
  disabled: boolean;
}) {
  const t = useTranslations("catalog.page");
  const visit = useListenVisit();
  const tracker = useBeacons(basePath, () => new ReleaseTracker(visit));
  const [players] = useState(() => new OnePlaying());
  // "New" means since the visit before this one. An answer renders the page
  // again after this visit's beacon moved the last visit to now, so the
  // badges stay as the visit began, like the visit id in ListenVisit.
  const [badges] = useState(() => new Map(tracks.map((track) => [track.id, track.isNew])));

  return (
    <ol aria-label={t("trackList")} className="flex flex-col divide-y divide-border border-t">
      <PreparingRefresh active={tracks.some((track) => track.player.kind === "preparing")} />
      {tracks.map((track, index) => (
        <CatalogTrack
          key={track.id}
          basePath={basePath}
          artistName={artistName}
          track={{ ...track, isNew: badges.get(track.id) ?? false }}
          position={index + 1}
          tracker={tracker}
          players={players}
          willPlayAction={willPlayAction}
          disabled={disabled}
        />
      ))}
    </ol>
  );
}

function CatalogTrack({
  basePath,
  artistName,
  track,
  position,
  tracker,
  players,
  willPlayAction,
  disabled,
}: {
  basePath: string;
  artistName: string | null;
  track: CatalogTrackItem;
  position: number;
  tracker: ReleaseTracker;
  players: OnePlaying;
  willPlayAction: WillPlayAction;
  disabled: boolean;
}) {
  const visit = useListenVisit();
  const { id } = track;
  const player = useOpenedPlayer(track.player);
  const controls = useCallback(
    (handle: PlayerControls | null) => players.set(id, handle),
    [players, id],
  );

  return (
    <CatalogTrackRow
      track={track}
      position={position}
      artistName={artistName}
      player={
        <TrackPlayer
          player={player}
          tracker={tracker.track(id)}
          trackName={track.name}
          highlight={track.highlight}
          controls={controls}
          onPlayingChange={(playing) => {
            if (playing) players.started(id);
          }}
          artist={track.artistDisplay ?? artistName}
          artworkUrl={track.artworkSrc}
        />
      }
      outNow={
        track.storeLinks.length > 0 ? (
          <OutNowLinks name={track.name} links={track.storeLinks} />
        ) : null
      }
      willPlayAction={willPlayAction}
      disabled={disabled}
      downloadHref={`${basePath}/download?${new URLSearchParams({ track: id, s: visit })}`}
    />
  );
}
