"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { ArtworkImage } from "./artwork-image";
import { ReleaseTracker } from "./listen-tracker";
import { useListenVisit } from "./listen-visit";
import { TrackPlayer, useBeacons, type PlayerControls } from "./listening-player";
import { OnePlaying } from "./one-playing";
import type { ReleasePlayerTrack } from "./release-player";
import { WillPlay, type WillPlayState } from "./will-play";

export interface CatalogTrackItem extends ReleasePlayerTrack {
  /** A short word beside the name: "New". */
  badge: string | null;
  /** A line under the answer, such as why the download is not there yet. */
  note: string | null;
  /**
   * The public links of a track that is out (release day), shown instead of
   * its player, answer and download; empty for a track that is not out.
   */
  storeLinks: { store: number; label: string | null; url: string }[];
}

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
  const [badges] = useState(() => new Map(tracks.map((track) => [track.id, track.badge])));

  return (
    <ol aria-label={t("trackList")} className="flex flex-col divide-y divide-border border-t">
      {tracks.map((track, index) => (
        <CatalogTrack
          key={track.id}
          basePath={basePath}
          artistName={artistName}
          track={{ ...track, badge: badges.get(track.id) ?? null }}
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
  const t = useTranslations("listen.release");
  const visit = useListenVisit();
  const { id } = track;
  const controls = useCallback(
    (handle: PlayerControls | null) => players.set(id, handle),
    [players, id],
  );

  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex items-center gap-3">
        {track.artworkSrc ? <ArtworkImage src={track.artworkSrc} alt="" size="sm" /> : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="font-medium break-words">
            <span className="text-muted-foreground">{position}. </span>
            {track.name}
            {track.badge ? (
              <span className="ms-2 border border-primary-ink px-1.5 py-0.5 align-middle font-pixel text-xs text-primary-ink">
                {track.badge}
              </span>
            ) : null}
          </p>
          {track.artist ? <p className="text-sm">{track.artist}</p> : null}
          {track.details ? <p className="text-sm text-muted-foreground">{track.details}</p> : null}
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
        <>
          <TrackPlayer
            player={track.player}
            tracker={tracker.track(id)}
            trackName={track.name}
            highlight={track.highlight}
            controls={controls}
            onPlayingChange={(playing) => {
              if (playing) players.started(id);
            }}
            artist={track.artist ?? artistName}
            artworkUrl={track.artworkSrc}
          />
          <div className="flex flex-wrap items-end justify-between gap-3">
            <WillPlay
              action={willPlayAction}
              initial={track.willPlay}
              disabled={disabled}
              track={{ id, name: track.name }}
            />
            {track.canDownload ? (
              <a
                href={`${basePath}/download?${new URLSearchParams({ track: id, s: visit })}`}
                aria-label={t("download", { track: track.name })}
                className={buttonVariants({ variant: "outline" })}
              >
                {t("downloadShort")}
              </a>
            ) : null}
          </div>
          {track.note ? <p className="text-sm text-muted-foreground">{track.note}</p> : null}
        </>
      )}
    </li>
  );
}

/** A track that is out: plain links to where it is, no store logo or script. */
function OutNowLinks({ name, links }: { name: string; links: CatalogTrackItem["storeLinks"] }) {
  const t = useTranslations("listen.outNow");
  return (
    <div className="flex flex-col gap-2">
      <p className="font-pixel text-sm text-primary">{t("banner")}</p>
      <ul className="flex flex-wrap gap-2" aria-label={t("buttonsFor", { track: name })}>
        {links.map((link) => (
          <li key={link.store}>
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className={buttonVariants({ variant: "outline" })}
            >
              {link.label ?? t("listen")}
              <span className="sr-only"> {t("opensNewTab")}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
