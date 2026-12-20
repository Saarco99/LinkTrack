import type { Metadata } from "next";
import { headers } from "next/headers";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ArtistAvatar } from "@/components/artist-avatar";
import { ArtworkImage } from "@/components/listen/artwork-image";
import { FeedbackForm } from "@/components/listen/feedback-form";
import { ListenFooter, LinkUnavailable, ListenShell } from "@/components/listen/listen-layout";
import { ListenVisit, VisitLink } from "@/components/listen/listen-visit";
import { ListeningPlayer } from "@/components/listen/listening-player";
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
import { submitFeedbackAction, submitWillPlayAction } from "./actions";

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
  const page = await loadListeningPage(token, requestHeaders);
  if (!page) return <LinkUnavailable />;
  const t = await getTranslations("listen");
  const { release } = page.content;

  return (
    <ListenShell>
      <ListenVisit sessionId={page.sessionId}>
        {release ? (
          <ReleaseHeader page={page} title={release.title} />
        ) : (
          <TrackHeader page={page} token={token} />
        )}

        <div className="flex flex-col gap-1">
          {release ? (
            <p>
              {page.firstName
                ? t("release.greeting", { name: page.firstName })
                : t("release.greetingNoName")}
            </p>
          ) : (
            <p>{page.firstName ? t("greeting", { name: page.firstName }) : t("greetingNoName")}</p>
          )}
          <p className="text-sm text-muted-foreground">{t("privateNote")}</p>
        </div>

        {page.artistPreview ? (
          <Alert>
            <AlertDescription>{t("artistPreview")}</AlertDescription>
          </Alert>
        ) : null}

        <section
          aria-labelledby="player-heading"
          className="flex flex-col gap-4 pixel-box border bg-card p-5"
        >
          <h2 id="player-heading" className="font-pixel text-xl">
            {t("player.heading")}
          </h2>
          {release ? (
            <ReleaseListening page={page} token={token} />
          ) : (
            <TrackListening page={page} token={token} />
          )}
        </section>

        <section
          aria-labelledby="feedback-heading"
          className="flex flex-col gap-4 pixel-box border bg-card p-5"
        >
          <div className="flex flex-col gap-1">
            <h2 id="feedback-heading" className="font-pixel text-xl">
              {t("feedback.heading")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("feedback.description")}</p>
          </div>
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
        </section>
      </ListenVisit>

      <ArtistAbout page={page} />
      <ListenFooter token={token} />
    </ListenShell>
  );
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

function ArtistLine({ page }: { page: ListeningPage }) {
  const { artistName, profileName, artistPictureId } = page.content;
  if (!artistName) return null;
  return (
    <div className="flex items-center gap-2">
      {profileName ? (
        <ArtistAvatar name={profileName} pictureId={artistPictureId} size="sm" />
      ) : null}
      <p className="text-sm text-muted-foreground">{artistName}</p>
    </div>
  );
}

async function TrackHeader({ page, token }: { page: ListeningPage; token: string }) {
  const t = await getTranslations("listen");
  const [track] = page.tracks;
  return (
    <header className="flex flex-col gap-6 sm:flex-row sm:items-center">
      {track.hasArtwork ? (
        <ArtworkImage
          src={`/l/${token}/artwork`}
          alt={t("artworkAlt", { track: trackName(track) })}
        />
      ) : null}
      <div className="flex min-w-0 flex-col gap-1">
        <ArtistLine page={page} />
        <h1 className="font-pixel text-4xl text-balance">
          {track.title}
          {track.version ? <span className="text-muted-foreground"> · {track.version}</span> : null}
        </h1>
        <TrackDetails track={track} />
      </div>
    </header>
  );
}

async function ReleaseHeader({ page, title }: { page: ListeningPage; title: string }) {
  const t = await getTranslations("listen.release");
  return (
    <header className="flex min-w-0 flex-col gap-1">
      <ArtistLine page={page} />
      <h1 className="font-pixel text-4xl text-balance">{title}</h1>
      <p className="text-sm text-muted-foreground">
        {t("trackCount", { count: page.tracks.length })}
      </p>
    </header>
  );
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

async function TrackDetails({ track }: { track: ListeningTrack }) {
  const t = await getTranslations("listen.details");
  const { bpm, musicalKey, genre } = track;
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
