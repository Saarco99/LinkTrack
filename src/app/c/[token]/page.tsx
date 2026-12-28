import type { Metadata } from "next";
import { headers } from "next/headers";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ArtistAbout } from "@/components/listen/artist-about";
import { CatalogPlayers } from "@/components/listen/catalog-players";
import { ReleaseHeading } from "@/components/listen/listen-heading";
import {
  LinkUnavailable,
  ListenFooter,
  ListenSection,
  ListenShell,
} from "@/components/listen/listen-layout";
import { ListenBackdrop } from "@/components/listen/listen-backdrop";
import { ListenVisit } from "@/components/listen/listen-visit";
import { PageWordsProvider } from "@/components/listen/page-words";
import { PageLoading } from "@/components/pixel/page-loading";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { shownLogoOf } from "@/server/domain/listening-look";
import { backdropOf } from "@/server/domain/listening-style";
import { formatDuration, trackLengthSeconds } from "@/server/domain/track-length";
import { loadCatalogPage, type CatalogPageTrack } from "@/server/services/catalog-page";
import { lookOfCatalogToken } from "@/server/services/listening-look";
import { wordsOfCatalogToken } from "@/server/services/page-words";
import { submitCatalogAnswerAction } from "./actions";

/** Waits for the token, like its layout: a layout's `instant` does not cover its pages. */
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("listen");
  // The listening page's title, open or not, so it reveals nothing.
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function CatalogPageRoute({ params }: PageProps<"/c/[token]">) {
  const t = await getTranslations("common");
  return (
    <Suspense
      fallback={
        <ListenShell>
          <PageLoading>{t("loading")}</PageLoading>
        </ListenShell>
      }
    >
      <Catalog params={params} />
    </Suspense>
  );
}

async function Catalog({ params }: Pick<PageProps<"/c/[token]">, "params">) {
  const [{ token }, requestHeaders] = await Promise.all([params, headers()]);
  // The catalog's open state and the session signature depend on the clock.
  await io();
  const [page, look, words] = await Promise.all([
    loadCatalogPage(token, requestHeaders),
    lookOfCatalogToken(token),
    wordsOfCatalogToken(token),
  ]);
  // The same for every closed link: also after their contact was deleted, the
  // opt-out still works, and this page is where they look for it.
  if (!page) return <LinkUnavailable optOutHref={`/c/${token}/opt-out`} />;
  const t = await getTranslations("catalog.page");
  const tListen = await getTranslations("listen");
  const basePath = `/c/${token}`;
  const heading =
    page.words.heading ??
    (page.artistName ? t("heading", { artist: page.artistName }) : t("headingNoName"));
  const withArtwork = page.tracks.find((track) => track.hasArtwork);
  const backdrop = backdropOf(
    look,
    withArtwork ? artworkPath(basePath, withArtwork.trackId) : null,
  );
  const ready = page.tracks.filter((track) => track.downloadState === "ready");
  const marked = ready.filter((track) => track.downloadIsMarked);

  return (
    <ListenShell>
      {backdrop ? <ListenBackdrop {...backdrop} /> : null}
      <ListenVisit sessionId={page.sessionId}>
        <PageWordsProvider words={words}>
          <ReleaseHeading
            artist={{
              name: page.artistName,
              profileName: page.artistName,
              pictureId: page.artistPictureId,
              logo: shownLogoOf(look),
            }}
            title={heading}
            trackCount={page.tracks.length}
          />
          <div className="flex flex-col gap-1">
            <p>{page.firstName ? t("greeting", { name: page.firstName }) : t("greetingNoName")}</p>
          </div>

          {page.artistPreview ? (
            <Alert>
              <AlertDescription>{tListen("artistPreview")}</AlertDescription>
            </Alert>
          ) : null}

          <ListenSection id="catalog-heading" title={page.words.section ?? t("section")}>
            {ready.length > 0 ? (
              <div className="flex flex-col gap-1 text-sm">
                <p className="text-muted-foreground">{t("downloadsHint")}</p>
                {marked.length > 0 ? (
                  <p>
                    {tListen(
                      marked.length === ready.length
                        ? "release.downloadsMarked"
                        : "release.someDownloadsMarked",
                    )}
                  </p>
                ) : null}
              </div>
            ) : null}
            <CatalogPlayers
              basePath={basePath}
              artistName={page.artistName}
              tracks={page.tracks.map((track) => ({
                id: track.trackId,
                name: trackName(track),
                artistDisplay: track.artistDisplay,
                status: track.status,
                bpm: track.bpm,
                musicalKey: track.musicalKey,
                genre: track.genre,
                lengthSeconds: lengthOf(track),
                artworkSrc: track.hasArtwork ? artworkPath(basePath, track.trackId) : null,
                isNew: track.isNew,
                willPlay: track.willPlay,
                download: track.downloadState,
                downloadFormat: track.downloadFormat?.toUpperCase() ?? null,
                player: track.player,
                highlight: highlightOf(track),
                storeLinks: track.releaseLinks,
              }))}
              willPlayAction={submitCatalogAnswerAction.bind(null, token)}
              disabled={page.artistPreview}
            />
          </ListenSection>
        </PageWordsProvider>
      </ListenVisit>

      <ArtistAbout
        artistName={page.artistName}
        artistBio={page.artistBio}
        artistLinks={page.artistLinks}
        profileName={page.artistName}
        artistPictureId={page.artistPictureId}
      />
      <ListenFooter basePath={basePath} />
    </ListenShell>
  );
}

function artworkPath(basePath: string, trackId: string): string {
  return `${basePath}/artwork?${new URLSearchParams({ track: trackId })}`;
}

function trackName({ title, version }: CatalogPageTrack): string {
  return version ? `${title} (${version})` : title;
}

function lengthOf({ durationSeconds, player }: CatalogPageTrack): number | null {
  return trackLengthSeconds(durationSeconds, "durationMs" in player ? player.durationMs : null);
}

function highlightOf({ highlightSeconds }: CatalogPageTrack) {
  return highlightSeconds === null
    ? null
    : { seconds: highlightSeconds, label: formatDuration(highlightSeconds) };
}
