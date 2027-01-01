import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArtistAvatar } from "@/components/artist-avatar";
import type { ArtistInPool, ArtistTrack } from "@/server/services/pool-artists";
import { SmallCover } from "./small-cover";

/**
 * What a listener sees of the artist behind a track, under the artist's name.
 * The artist's own preview is this same card.
 */
export function ArtistCard({
  artist: { name, pictureId, bio, links, tracks },
  coverOf,
  onOpen,
}: {
  artist: ArtistInPool;
  coverOf: (track: ArtistTrack) => string | null;
  /** Set where a track opens in the feed. */
  onOpen?: () => void;
}) {
  const t = useTranslations("pool.artist");
  const tFeed = useTranslations("pool.feed");
  const tLinks = useTranslations("listen.artistLinks");
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-4">
        <ArtistAvatar name={name} pictureId={pictureId} size="lg" />
        {bio ? <p className="min-w-0 whitespace-pre-line wrap-anywhere">{bio}</p> : null}
      </div>
      {links.length > 0 ? (
        <ul aria-label={tLinks("label", { artist: name })} className="flex flex-wrap gap-x-5">
          {links.map((link) => (
            <li key={link.name}>
              <a
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-8 items-center underline underline-offset-4 hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none pointer-coarse:min-h-11"
              >
                {tLinks(link.name)}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <section className="flex flex-col gap-2">
        <h3 className="font-pixel text-base">{t("others")}</h3>
        {tracks.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("none")}</p>
        ) : (
          <ul className="flex flex-col divide-y border-y">
            {tracks.map((track) => (
              <li key={track.entryId} className="relative flex min-w-0 gap-3 py-3">
                <SmallCover src={coverOf(track)} />
                <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                  <p className="font-medium wrap-anywhere">
                    {onOpen ? (
                      <Link
                        href={`/pool?track=${track.entryId}`}
                        onClick={onOpen}
                        // The whole row opens it.
                        className="underline underline-offset-4 after:absolute after:inset-0 hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                      >
                        <TrackName track={track} />
                      </Link>
                    ) : (
                      <TrackName track={track} />
                    )}
                  </p>
                  <p className="flex flex-wrap gap-x-3 text-sm wrap-anywhere text-muted-foreground empty:hidden">
                    {track.bpm === null ? null : <span>{tFeed("bpm", { bpm: track.bpm })}</span>}
                    {track.musicalKey === null ? null : <bdi>{track.musicalKey}</bdi>}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const TrackName = ({ track: { title, version } }: { track: ArtistTrack }) => (
  <bdi>{version ? `${title} ${version}` : title}</bdi>
);
