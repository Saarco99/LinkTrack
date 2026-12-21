import type { Metadata } from "next";
import { headers } from "next/headers";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ArtistAvatar } from "@/components/artist-avatar";
import { ArtworkImage } from "@/components/listen/artwork-image";
import { FeedbackForm } from "@/components/listen/feedback-form";
import {
  ReleaseHeading,
  TrackHeading,
  type ListenArtist,
} from "@/components/listen/listen-heading";
import {
  LinkUnavailable,
  ListenFooter,
  ListenGreeting,
  ListenSection,
  ListenShell,
} from "@/components/listen/listen-layout";
import { ListenBackdrop } from "@/components/listen/listen-backdrop";
import { ListenVisit, VisitLink } from "@/components/listen/listen-visit";
import { ListeningPlayer } from "@/components/listen/listening-player";
import { MoreFromMeSection } from "@/components/listen/more-from-me";
import { OwnQuestionsForm } from "@/components/listen/own-questions-form";
import { ReleasePlayer } from "@/components/listen/release-player";
import { WillPlay } from "@/components/listen/will-play";
import { PageLoading } from "@/components/pixel/page-loading";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import type { FormValues } from "@/lib/form";
import type { ArtistLinks } from "@/server/db/schema";
import { formatDuration } from "@/server/domain/tracks";
import type { FeedbackView } from "@/server/repositories/listen-links";
import {
  loadListeningPage,
  type ListeningPage,
  type ListeningTrack,
} from "@/server/services/listening";
import { shownLogoOf, type SavedLook } from "@/server/domain/listening-look";
import { artistBackdropPath } from "@/server/domain/listening-style";
import { initialAnswers } from "@/server/domain/own-questions";
import { lookOfListenToken } from "@/server/services/listening-look";
import { extrasOfListenToken } from "@/server/services/page-extras";
import { submitAnswersAction, submitFeedbackAction, submitWillPlayAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("listen");
  // The same title for every link, open or not, so it reveals nothing.
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function ListeningPageRoute({ params }: PageProps<"/l/[token]">) {
  const t = await getTranslations("common");
  return (
    <Suspense
      fallback={
        <ListenShell>
          <PageLoading>{t("loading")}</PageLoading>
        </ListenShell>
      }
    >
      <Listening params={params} />
    </Suspense>
  );
}

async function Listening({ params }: Pick<PageProps<"/l/[token]">, "params">) {
  const [{ token }, requestHeaders] = await Promise.all([params, headers()]);
  // The link's open state and the session signature depend on the clock.
  await io();
  const [page, look, extras] = await Promise.all([
    loadListeningPage(token, requestHeaders),
    lookOfListenToken(token),
    extrasOfListenToken(token),
  ]);
  if (!page) return <LinkUnavailable />;
  const t = await getTranslations("listen");
  const { release, artistName, profileName, artistPictureId } = page.content;
  const [firstTrack] = page.tracks;
  const artist: ListenArtist = {
    name: artistName,
    profileName,
    pictureId: artistPictureId,
    logo: shownLogoOf(look),
  };

  const backdrop = backdropOf(look, page, token);

  return (
    <ListenShell>
      {backdrop ? <ListenBackdrop {...backdrop} /> : null}
      <ListenVisit sessionId={page.sessionId}>
        {release ? (
          <ReleaseHeading artist={artist} title={release.title} trackCount={page.tracks.length} />
        ) : (
          <TrackHeading
            artist={artist}
            track={firstTrack}
            artwork={
              firstTrack.hasArtwork ? (
                <ArtworkImage
                  src={`/l/${token}/artwork`}
                  alt={t("artworkAlt", { track: trackName(firstTrack) })}
                />
              ) : null
            }
          />
        )}

        <ListenGreeting firstName={page.firstName} isRelease={release !== null} />

        {page.artistPreview ? (
          <Alert>
            <AlertDescription>{t("artistPreview")}</AlertDescription>
          </Alert>
        ) : null}

        <ListenSection id="player-heading" title={t("player.heading")}>
          {release ? (
            <ReleaseListening page={page} token={token} />
          ) : (
            <TrackListening page={page} token={token} />
          )}
        </ListenSection>

        <ListenSection
          id="feedback-heading"
          title={t("feedback.heading")}
          description={t("feedback.description")}
        >
          <FeedbackForm
            action={submitFeedbackAction.bind(null, token)}
            initial={feedbackValues(page.feedback)}
            disabled={page.artistPreview}
            tracks={
              release
                ? page.tracks.map((track) => ({ id: track.trackId, name: trackName(track) }))
                : null
            }
          />
        </ListenSection>

        {extras.questions.length > 0 ? (
          <ListenSection
            id="own-questions-heading"
            title={t("ownQuestions.heading")}
            description={t("ownQuestions.description")}
          >
            <OwnQuestionsForm
              questions={extras.questions}
              action={submitAnswersAction.bind(null, token)}
              initial={initialAnswers(extras.questions, extras.answers)}
              disabled={page.artistPreview}
            />
          </ListenSection>
        ) : null}
      </ListenVisit>

      <ArtistAbout page={page} />
      <MoreFromMeSection links={extras.moreFromMe} artistName={profileName ?? artistName} />
      <ListenFooter token={token} />
    </ListenShell>
  );
}

/** The picture behind the page, when the look has one and there is a picture to show. */
function backdropOf(
  look: SavedLook | null,
  page: ListeningPage,
  token: string,
): { src: string; blur: boolean } | null {
  const backdrop = look?.style.backdrop;
  if (backdrop?.kind === "picture") {
    return { src: artistBackdropPath(backdrop.picture.id), blur: false };
  }
  if (backdrop?.kind !== "artwork") return null;
  const withArtwork = page.tracks.find((track) => track.hasArtwork);
  if (!withArtwork) return null;
  const src = page.content.release
    ? `/l/${token}/artwork?${new URLSearchParams({ track: withArtwork.trackId })}`
    : `/l/${token}/artwork`;
  return { src, blur: true };
}

function trackName({ title, version }: ListeningTrack): string {
  return version ? `${title} (${version})` : title;
}

/** The artist's own number, or else what the uploaded file says. */
function lengthOf({ durationSeconds, player }: ListeningTrack): string | null {
  if (durationSeconds !== null) return formatDuration(durationSeconds);
  return player.kind === "audio" && player.durationMs !== null
    ? formatDuration(Math.round(player.durationMs / 1000))
    : null;
}

function highlightOf({ highlightSeconds }: ListeningTrack) {
  return highlightSeconds === null
    ? null
    : { seconds: highlightSeconds, label: formatDuration(highlightSeconds) };
}

/** A single track: its player, its download and its one-tap answer. */
async function TrackListening({ page, token }: { page: ListeningPage; token: string }) {
  const t = await getTranslations("listen");
  const [track] = page.tracks;
  return (
    <>
      <ListeningPlayer
        token={token}
        player={track.player}
        trackName={trackName(track)}
        artist={page.content.artistName}
        artworkUrl={track.hasArtwork ? `/l/${token}/artwork` : null}
        highlight={highlightOf(track)}
      />
      {track.download === "ready" ? (
        <div className="flex flex-wrap items-center gap-3">
          <VisitLink
            path={`/l/${token}/download`}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("download.button")}
          </VisitLink>
          <p className="text-xs text-muted-foreground">{t("download.hint")}</p>
          {track.downloadIsMarked ? <p className="w-full text-sm">{t("download.marked")}</p> : null}
        </div>
      ) : null}
      {page.soundcloudLink ? (
        <div className="flex flex-wrap items-center gap-3">
          <VisitLink
            path={`/l/${token}/soundcloud`}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "outline" })}
          >
            {t("openInSoundCloud.button")}
          </VisitLink>
          <p className="text-xs text-muted-foreground">{t("openInSoundCloud.hint")}</p>
        </div>
      ) : null}
      {track.download === "needs_feedback" ? <DownloadLocked text={t("download.locked")} /> : null}
      <WillPlay
        action={submitWillPlayAction.bind(null, token)}
        initial={track.willPlay}
        disabled={page.artistPreview}
      />
    </>
  );
}

/** A release: the track list that plays on, with an answer and a download per track. */
async function ReleaseListening({ page, token }: { page: ListeningPage; token: string }) {
  const t = await getTranslations("listen");
  const { tracks } = page;
  const ready = tracks.filter((track) => track.download === "ready");
  const marked = ready.filter((track) => track.downloadIsMarked);
  return (
    <>
      {tracks.some((track) => track.download === "needs_feedback") ? (
        <DownloadLocked text={t("release.downloadsLocked")} />
      ) : null}
      {ready.length > 0 ? (
        <div className="flex flex-col gap-1 text-sm">
          <p className="text-muted-foreground">{t("release.downloadsHint")}</p>
          {marked.length > 0 ? (
            <p>
              {t(
                marked.length === ready.length
                  ? "release.downloadsMarked"
                  : "release.someDownloadsMarked",
              )}
            </p>
          ) : null}
        </div>
      ) : null}
      <ReleasePlayer
        token={token}
        artistName={page.content.artistName}
        tracks={tracks.map((track) => ({
          id: track.trackId,
          name: trackName(track),
          artist: track.artistDisplay === page.content.artistName ? null : track.artistDisplay,
          details: [
            track.bpm === null ? null : t("release.bpm", { bpm: track.bpm }),
            track.musicalKey,
            track.genre,
          ]
            .filter((detail) => detail !== null)
            .join(" · "),
          length: lengthOf(track),
          artworkSrc: track.hasArtwork
            ? `/l/${token}/artwork?${new URLSearchParams({ track: track.trackId })}`
            : null,
          player: track.player,
          highlight: highlightOf(track),
          willPlay: track.willPlay,
          canDownload: track.download === "ready",
        }))}
        willPlayAction={submitWillPlayAction.bind(null, token)}
        disabled={page.artistPreview}
      />
    </>
  );
}

async function DownloadLocked({ text }: { text: string }) {
  const t = await getTranslations("listen.download");
  return (
    <p className="text-sm text-muted-foreground">
      {text}{" "}
      <a href="#feedback-heading" className="underline underline-offset-4 hover:text-foreground">
        {t("lockedLink")}
      </a>
    </p>
  );
}

const LINK_ORDER = [
  "soundcloud",
  "instagram",
  "spotify",
  "beatport",
  "bandcamp",
  "website",
] as const satisfies readonly (keyof ArtistLinks)[];

async function ArtistAbout({ page }: { page: ListeningPage }) {
  const t = await getTranslations("listen.artistLinks");
  const { artistName, artistBio, artistLinks, profileName, artistPictureId } = page.content;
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

function feedbackValues(feedback: FeedbackView | null): FormValues | null {
  if (!feedback) return null;
  return {
    rating: feedback.rating === null ? "" : String(feedback.rating),
    preferredVersion: feedback.preferredVersion ?? "",
    favoriteTrack: feedback.favoriteTrackId ?? "",
    comment: feedback.comment ?? "",
    creditName: feedback.creditName ?? "",
    ...(feedback.publicCredit ? { publicCredit: "on" } : {}),
  };
}
