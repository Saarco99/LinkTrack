"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import type { CatalogDownloadState } from "@/server/domain/catalog";
import { formatDuration } from "@/server/domain/track-length";
import type { TrackStatus } from "@/server/domain/tracks";
import { ArtworkImage } from "./artwork-image";
import { WillPlay, type WillPlayState } from "./will-play";

/** What a catalog shows of one track. */
export interface CatalogTrackFace {
  id: string;
  /** The title, with the version. */
  name: string;
  /** The track's own artist name; the row shows it only where it differs from the page's. */
  artistDisplay: string | null;
  status: TrackStatus;
  bpm: number | null;
  musicalKey: string | null;
  genre: string | null;
  /** When it is known (trackLengthSeconds). */
  lengthSeconds: number | null;
  artworkSrc: string | null;
  /** Added since the person's last visit. */
  isNew: boolean;
  willPlay: "yes" | "maybe" | "no" | null;
  download: CatalogDownloadState;
  /** What the person gets, such as "WAV"; the preview does not say. */
  downloadFormat?: string | null;
}

/**
 * One track of a catalog, as the person's page shows it (CatalogPlayers) and
 * the artist's preview of that page (the catalog editor), so the two cannot
 * drift apart. Only the player and the download's address differ.
 */
export function CatalogTrackRow({
  track,
  position,
  artistName,
  player,
  outNow,
  willPlayAction,
  disabled,
  downloadHref,
}: {
  track: CatalogTrackFace;
  position: number;
  /** The name at the top of the page. */
  artistName: string | null;
  /** The page's player; the preview has none. */
  player?: ReactNode;
  /** For a track that is out: shown instead of the player, the answer and the download. */
  outNow: ReactNode;
  willPlayAction: (state: WillPlayState, formData: FormData) => Promise<WillPlayState>;
  /** The artist is previewing the page. */
  disabled: boolean;
  /** Where a ready download leads; in the preview, nowhere. */
  downloadHref?: string;
}) {
  const t = useTranslations("catalog.page");
  const tRelease = useTranslations("listen.release");
  const artist = track.artistDisplay === artistName ? null : track.artistDisplay;
  const details = [
    t(`status.${track.status}`),
    track.bpm === null ? null : tRelease("bpm", { bpm: track.bpm }),
    track.musicalKey,
    track.genre,
  ]
    .filter((detail) => detail !== null)
    .join(" · ");
  const download = buttonVariants({ variant: "outline" });

  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex items-center gap-3">
        {track.artworkSrc ? <ArtworkImage src={track.artworkSrc} alt="" size="sm" /> : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="font-medium break-words">
            <span className="text-muted-foreground">{position}. </span>
            {track.name}
            {track.isNew ? (
              <span className="ms-2 border border-primary-ink px-1.5 py-0.5 align-middle font-pixel text-xs text-primary-ink">
                {t("new")}
              </span>
            ) : null}
          </p>
          {artist ? <p className="text-sm">{artist}</p> : null}
          <p className="text-sm text-muted-foreground">{details}</p>
        </div>
        {track.lengthSeconds !== null ? (
          <span className="shrink-0 font-pixel text-sm text-muted-foreground tabular-nums">
            {formatDuration(track.lengthSeconds)}
          </span>
        ) : null}
      </div>
      {outNow ?? (
        <>
          {player}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <WillPlay
              action={willPlayAction}
              initial={track.willPlay}
              disabled={disabled}
              track={{ id: track.id, name: track.name }}
            />
            {track.download !== "ready" ? null : downloadHref ? (
              <div className="flex items-center gap-3">
                {track.downloadFormat ? (
                  <span className="text-xs text-muted-foreground">
                    {tRelease("downloadFormat", { format: track.downloadFormat })}
                  </span>
                ) : null}
                <a
                  href={downloadHref}
                  aria-label={tRelease("download", { track: track.name })}
                  className={download}
                >
                  {tRelease("downloadShort")}
                </a>
              </div>
            ) : (
              <span className={download}>{tRelease("downloadShort")}</span>
            )}
          </div>
          {track.download === "needs_answer" ? (
            <p className="text-sm text-muted-foreground">{t("answerFirst")}</p>
          ) : null}
        </>
      )}
    </li>
  );
}
