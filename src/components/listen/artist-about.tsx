import { useTranslations } from "next-intl";
import { ArtistAvatar } from "@/components/artist-avatar";
import type { ArtistLinks } from "@/server/db/schema";
import type { PagePart } from "@/server/domain/page-versions";

const LINK_ORDER = [
  "soundcloud",
  "instagram",
  "spotify",
  "beatport",
  "bandcamp",
  "website",
] as const satisfies readonly (keyof ArtistLinks)[];

export interface AboutArtist {
  artistName: string | null;
  artistBio: string | null;
  artistLinks: ArtistLinks;
  profileName: string | null;
  artistPictureId: string | null;
}

/** What is left of it on a page that hides parts (domain/page-versions.ts). */
export const aboutWithout = (about: AboutArtist, hides: readonly PagePart[]): AboutArtist => ({
  ...about,
  ...(hides.includes("about") ? { artistBio: null, artistPictureId: null } : {}),
  ...(hides.includes("links") ? { artistLinks: {} } : {}),
});

/** The artist's picture, bio and profile links under a listening or catalog page. */
export function ArtistAbout({
  artistName,
  artistBio,
  artistLinks,
  profileName,
  artistPictureId,
}: AboutArtist) {
  const t = useTranslations("listen.artistLinks");
  const links = LINK_ORDER.flatMap((name) => {
    const url = artistLinks[name];
    return url?.startsWith("https://") ? [{ name, url }] : [];
  });
  if (!artistBio && links.length === 0 && !artistPictureId) return null;
  return (
    <section className="flex flex-col gap-3 text-sm">
      {profileName && artistPictureId ? (
        <div className="flex items-center gap-3">
          <ArtistAvatar name={profileName} pictureId={artistPictureId} size="lg" />
          <p className="font-pixel text-lg">{profileName}</p>
        </div>
      ) : null}
      {artistBio ? <p className="whitespace-pre-line text-muted-foreground">{artistBio}</p> : null}
      {links.length > 0 ? (
        <ul
          aria-label={t("label", { artist: artistName ?? "" })}
          className="flex flex-wrap gap-x-4 gap-y-1"
        >
          {links.map((link) => (
            <li key={link.name}>
              <a
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-foreground"
              >
                {t(link.name)}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
