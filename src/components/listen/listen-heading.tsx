import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ArtistAvatar } from "@/components/artist-avatar";
import type { ShownLogo } from "@/server/domain/listening-look";
import { ArtistLogo } from "./artist-logo";

export interface ListenArtist {
  /** The artist line of the music. */
  name: string | null;
  /** The profile's own name, which the picture and the logo belong to. */
  profileName: string | null;
  pictureId: string | null;
  logo: ShownLogo | null;
}

/** Who made it. A logo stands above the name, in place of the small picture beside it. */
function ArtistLine({ name, profileName, pictureId, logo }: ListenArtist) {
  if (!name) return null;
  return (
    <div className="flex items-center gap-2">
      {profileName && !logo ? (
        <ArtistAvatar name={profileName} pictureId={pictureId} size="sm" />
      ) : null}
      <p className="text-sm text-muted-foreground">{name}</p>
    </div>
  );
}

export interface HeadingTrack {
  title: string;
  version: string | null;
  bpm: number | null;
  musicalKey: string | null;
  genre: string | null;
}

/** The top of a listening page for one track. `@container`: the preview in the settings is narrow on every screen. */
export function TrackHeading({
  artist,
  track,
  artwork,
}: {
  artist: ListenArtist;
  track: HeadingTrack;
  artwork: ReactNode;
}) {
  return (
    <header className="@container flex flex-col gap-6">
      {artist.logo ? <ArtistLogo logo={artist.logo} artistName={artist.profileName} /> : null}
      <div className="flex flex-col gap-6 @xl:flex-row @xl:items-center">
        {artwork}
        <div className="flex min-w-0 flex-col gap-1">
          <ArtistLine {...artist} />
          <h1 className="font-pixel text-4xl text-balance">
            {track.title}
            {track.version ? (
              <span className="text-muted-foreground"> · {track.version}</span>
            ) : null}
          </h1>
          <TrackDetails track={track} />
        </div>
      </div>
    </header>
  );
}

/** The same for an EP or album. */
export function ReleaseHeading({
  artist,
  title,
  trackCount,
}: {
  artist: ListenArtist;
  title: string;
  trackCount: number;
}) {
  const t = useTranslations("listen.release");
  return (
    <header className="flex min-w-0 flex-col gap-6">
      {artist.logo ? <ArtistLogo logo={artist.logo} artistName={artist.profileName} /> : null}
      <div className="flex min-w-0 flex-col gap-1">
        <ArtistLine {...artist} />
        <h1 className="font-pixel text-4xl text-balance">{title}</h1>
        <p className="text-sm text-muted-foreground">{t("trackCount", { count: trackCount })}</p>
      </div>
    </header>
  );
}

function TrackDetails({ track: { bpm, musicalKey, genre } }: { track: HeadingTrack }) {
  const t = useTranslations("listen.details");
  const details = [
    bpm === null ? null : ([t("bpm"), String(bpm)] as const),
    musicalKey === null ? null : ([t("key"), musicalKey] as const),
    genre === null ? null : ([t("genre"), genre] as const),
  ].filter((detail) => detail !== null);
  if (details.length === 0) return null;
  return (
    <dl aria-label={t("label")} className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {details.map(([label, value]) => (
        <div key={label} className="flex gap-1">
          <dt className="text-muted-foreground">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
