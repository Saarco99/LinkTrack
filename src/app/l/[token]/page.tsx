import type { Metadata } from "next";
import { headers } from "next/headers";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { aboutWithout, ArtistAbout } from "@/components/listen/artist-about";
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
import { OutNowButtons } from "@/components/listen/out-now";
import { OwnQuestions } from "@/components/listen/own-questions";
import { PageWordsProvider } from "@/components/listen/page-words";
import { ReleasePlayer } from "@/components/listen/release-player";
import { WillPlay } from "@/components/listen/will-play";
import { PixelIcon } from "@/components/pixel/icons";
import { PageLoading } from "@/components/pixel/page-loading";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import type { FormValues } from "@/lib/form";
import { askedQuestion } from "@/server/domain/listening/feedback";
import { buttonQuestionsOf, isWritten, savedAnswer } from "@/server/domain/page-questions";
import type { ShownPage } from "@/server/domain/page-versions";
import { linkIdOfSentKey } from "@/server/domain/sent-to-you";
import { formatDuration } from "@/server/domain/track-length";
import type { FeedbackView } from "@/server/repositories/listen-links";
import {
  loadListeningPage,
  loadOutNowPage,
  openListenLinkForRender,
  type ListeningPage,
  type ListeningTrack,
  type OutNowPage,
} from "@/server/services/listening";
import { hasOptedOut } from "@/server/services/opt-out";
import { poolLineOfListenToken } from "@/server/services/pool-line";
import { shownLogoOf, type SavedLook } from "@/server/domain/listening-look";
import { backdropOf } from "@/server/domain/listening-style";
import { catalogOfListenToken } from "@/server/services/catalog-page";
import { lookOfListenToken } from "@/server/services/listening-look";
import { pageOfListenToken } from "@/server/services/page-words";
import { submitFeedbackAction, submitOwnAnswerAction, submitWillPlayAction } from "./actions";

/** Waits for the token, like its layout: a layout's `instant` does not cover its pages. */
export const instant = false;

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
  // Asked first and alone, so that a closed link gets the same answer as one that never was.
  if ((await openListenLinkForRender(token)) === null) return <LinkUnavailable />;
  const [page, outNow, look, shown, hearMore, optedOut, poolLine] = await Promise.all([
    loadListeningPage(token, requestHeaders),
    loadOutNowPage(token, requestHeaders),
    lookOfListenToken(token),
    pageOfListenToken(token),
    catalogOfListenToken(token),
    hasOptedOut(token),
    poolLineOfListenToken(token),
  ]);
  if (outNow) {
    return (
      <OutNow page={outNow} token={token} look={look} hearMore={hearMore} optedOut={optedOut} />
    );
  }
  if (!page) return <LinkUnavailable />;
  const { words, questions } = shown;
  const t = await getTranslations("listen");
  const { release, artistName, profileName, artistPictureId } = page.content;
  const [firstTrack] = page.tracks;
  const artist: ListenArtist = {
    name: artistName,
    profileName,
    pictureId: shown.hides.includes("about") ? null : artistPictureId,
    logo: shownLogoOf(look),
  };

  const withArtwork = page.tracks.find((track) => track.hasArtwork);
  // A release serves each track's artwork by its id; a single track has one.
  const artworkSrc = !withArtwork
    ? null
    : release
      ? `/l/${token}/artwork?${new URLSearchParams({ track: withArtwork.trackId })}`
      : `/l/${token}/artwork`;
  const backdrop = backdropOf(look, artworkSrc);

  return (
    <ListenShell>
      {backdrop ? <ListenBackdrop {...backdrop} /> : null}
      <BackToSent token={token} />
      <ListenVisit sessionId={page.sessionId}>
        <PageWordsProvider words={words}>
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

          <ListenGreeting
            firstName={page.firstName}
            isRelease={release !== null}
            opening={words.opening}
          />

          {page.artistPreview ? (
            <Alert>
              <AlertDescription>{t("artistPreview")}</AlertDescription>
            </Alert>
          ) : null}

          <ListenSection id="player-heading" title={t("player.heading")}>
            {release ? (
              <ReleaseListening page={page} token={token} />
            ) : (
              <TrackListening page={page} shown={shown} token={token} />
            )}
          </ListenSection>

          <ListenSection
            id="feedback-heading"
            title={words.feedbackHeading ?? t("feedback.heading")}
            description={t(release ? "feedback.descriptionRelease" : "feedback.description")}
          >
            <FeedbackForm
              action={submitFeedbackAction.bind(null, token)}
              initial={feedbackValues(page.feedback)}
              commentQuestion={askedQuestion(page.feedback, words.comment ?? t("feedback.comment"))}
              questions={questions.filter(isWritten).map((question) => ({
                text: question.text,
                answer: savedAnswer(question, page.feedback?.ownAnswers ?? []),
              }))}
              disabled={page.artistPreview}
              tracks={
                release
                  ? page.tracks.map((track) => ({ id: track.trackId, name: trackName(track) }))
                  : null
              }
            />
            {poolLine &&
            linkIdOfSentKey(token) === null &&
            page.feedback &&
            !page.artistPreview &&
            !optedOut ? (
              <PoolLine />
            ) : null}
          </ListenSection>
        </PageWordsProvider>
      </ListenVisit>

      {hearMore ? (
        <a
          href={`/l/${token}/catalog`}
          className={`${buttonVariants({ variant: "outline" })} self-start`}
        >
          {t("hearMore")}
        </a>
      ) : null}
      <ArtistAbout {...aboutWithout(page.content, shown.hides)} />
      <ListenFooter
        basePath={`/l/${token}`}
        optedOutOf={optedOut ? { artist: profileName } : null}
      />
    </ListenShell>
  );
}

/** For the signed-in person who opened the page from their list (ADR-0011). */
async function BackToSent({ token }: { token: string }) {
  if (linkIdOfSentKey(token) === null) return null;
  const t = await getTranslations("listen");
  return (
    // A whole new document: this page's strict CSP must not stay for the app.
    // eslint-disable-next-line @next/next/no-html-link-for-pages
    <a
      href="/pool/inbox?show=sent"
      className="tap-room inline-flex items-center gap-2 self-start text-sm text-muted-foreground hover:text-foreground"
    >
      <PixelIcon name="back" className="rtl:-scale-x-100" />
      {t("backToSent")}
    </a>
  );
}

/** For somebody who answered. Its address says nothing about them, the artist or the link. */
async function PoolLine() {
  const t = await getTranslations("listen");
  return (
    <a
      href="/sign-up/listener"
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      className="tap-room self-start text-sm underline underline-offset-4 hover:text-primary-ink"
    >
      {t("poolLine")}
      <span className="sr-only"> {t("outNow.opensNewTab")}</span>
    </a>
  );
}

/**
 * The page of a track that is out (release day): who made it, an "Out now"
 * banner and one plain button per public link. No player, no download and
 * no feedback: the private audio is gone. The tracking notice and the
 * opt-out link stay.
 */
async function OutNow({
  page,
  token,
  look,
  hearMore,
  optedOut,
}: {
  page: OutNowPage;
  token: string;
  look: SavedLook | null;
  hearMore: boolean;
  optedOut: boolean;
}) {
  const t = await getTranslations("listen");
  const { track, content } = page;
  const artist: ListenArtist = {
    name: content.artistName,
    profileName: content.profileName,
    pictureId: content.artistPictureId,
    logo: shownLogoOf(look),
  };
  const backdrop = backdropOf(look, track.hasArtwork ? `/l/${token}/artwork` : null);
  return (
    <ListenShell>
      {backdrop ? <ListenBackdrop {...backdrop} /> : null}
      <BackToSent token={token} />
      <ListenVisit sessionId={page.sessionId}>
        <TrackHeading
          artist={artist}
          track={track}
          artwork={
            track.hasArtwork ? (
              <ArtworkImage
                src={`/l/${token}/artwork`}
                alt={t("artworkAlt", { track: trackName(track) })}
              />
            ) : null
          }
        />
        {page.artistPreview ? (
          <Alert>
            <AlertDescription>{t("outNow.artistPreview")}</AlertDescription>
          </Alert>
        ) : null}
        <section
          aria-labelledby="out-now-heading"
          className="flex flex-col gap-4 pixel-box border border-primary bg-card p-5"
        >
          <div className="flex flex-col gap-1">
            <h2 id="out-now-heading" className="font-pixel text-2xl text-primary">
              {t("outNow.banner")}
            </h2>
            <p>
              {page.firstName
                ? t("outNow.thanks", { name: page.firstName })
                : t("outNow.thanksNoName")}
            </p>
          </div>
          <OutNowButtons basePath={`/l/${token}`} buttons={page.links} />
        </section>
      </ListenVisit>
      {hearMore ? (
        <a
          href={`/l/${token}/catalog`}
          className={`${buttonVariants({ variant: "outline" })} self-start`}
        >
          {t("hearMore")}
        </a>
      ) : null}
      <ArtistAbout {...content} />
      <ListenFooter
        basePath={`/l/${token}`}
        outNow
        optedOutOf={optedOut ? { artist: content.profileName } : null}
      />
    </ListenShell>
  );
}

function trackName({ title, version }: Pick<ListeningTrack, "title" | "version">): string {
  return version ? `${title} (${version})` : title;
}

/** The artist's own number, or else what the uploaded file says. */
function lengthOf({ durationSeconds, player }: ListeningTrack): string | null {
  if (durationSeconds !== null) return formatDuration(durationSeconds);
  return "durationMs" in player && player.durationMs !== null
    ? formatDuration(Math.round(player.durationMs / 1000))
    : null;
}

function highlightOf({ highlightSeconds }: ListeningTrack) {
  return highlightSeconds === null
    ? null
    : { seconds: highlightSeconds, label: formatDuration(highlightSeconds) };
}

/** A single track: its player, its download and its one-tap answer. */
async function TrackListening({
  page,
  shown,
  token,
}: {
  page: ListeningPage;
  shown: ShownPage;
  token: string;
}) {
  const t = await getTranslations("listen");
  const [track] = page.tracks;
  return (
    <>
      <ListeningPlayer
        basePath={`/l/${token}`}
        player={track.player}
        trackName={trackName(track)}
        artist={page.content.artistName}
        artworkUrl={track.hasArtwork ? `/l/${token}/artwork` : null}
        highlight={shown.hides.includes("highlight") ? null : highlightOf(track)}
      />
      {track.download === "ready" ? (
        <div className="flex flex-wrap items-center gap-3">
          <VisitLink
            path={`/l/${token}/download`}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("download.button")}
          </VisitLink>
          <p className="text-xs text-muted-foreground">
            {track.downloadFormat
              ? t("download.hintWithFormat", { format: track.downloadFormat })
              : t("download.hint")}
          </p>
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
      {track.download === "needs_feedback" ? (
        <DownloadLocked
          text={t(shown.questions.length > 0 ? "download.lockedQuestions" : "download.locked")}
        />
      ) : null}
      {shown.asksWillPlay ? (
        <WillPlay
          action={submitWillPlayAction.bind(null, token)}
          initial={track.willPlay}
          disabled={page.artistPreview}
        />
      ) : null}
      <OwnQuestions
        action={submitOwnAnswerAction.bind(null, token)}
        questions={buttonQuestionsOf(shown.questions, page.feedback?.ownAnswers ?? [])}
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
        basePath={`/l/${token}`}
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
          downloadFormat: track.downloadFormat?.toUpperCase() ?? null,
          storeLinks: track.storeLinks,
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
