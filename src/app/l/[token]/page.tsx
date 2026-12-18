import type { Metadata } from "next";
import { headers } from "next/headers";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ArtistAvatar } from "@/components/artist-avatar";
import { ArtworkImage } from "@/components/listen/artwork-image";
import { FeedbackForm } from "@/components/listen/feedback-form";
import { ListenFooter, LinkUnavailable, ListenShell } from "@/components/listen/listen-layout";
import { ListeningPlayer } from "@/components/listen/listening-player";
import { WillPlay } from "@/components/listen/will-play";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import type { FormValues } from "@/lib/form";
import type { ArtistLinks } from "@/server/db/schema";
import { formatDuration } from "@/server/domain/tracks";
import type { FeedbackView } from "@/server/repositories/listen-links";
import { loadListeningPage, type ListeningPage } from "@/server/services/listening";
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
          <p className="text-muted-foreground">{t("loading")}</p>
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
  const { content } = page;
  const trackName = content.version ? `${content.title} (${content.version})` : content.title;

  return (
    <ListenShell>
      <header className="flex flex-col gap-6 sm:flex-row sm:items-center">
        {content.hasArtwork ? (
          <ArtworkImage src={`/l/${token}/artwork`} alt={t("artworkAlt", { track: trackName })} />
        ) : null}
        <div className="flex min-w-0 flex-col gap-1">
          {content.artistName ? (
            <div className="flex items-center gap-2">
              {content.profileName ? (
                <ArtistAvatar
                  name={content.profileName}
                  pictureId={content.artistPictureId}
                  size="sm"
                />
              ) : null}
              <p className="text-sm text-muted-foreground">{content.artistName}</p>
            </div>
          ) : null}
          <h1 className="font-pixel text-4xl text-balance">
            {content.title}
            {content.version ? (
              <span className="text-muted-foreground"> · {content.version}</span>
            ) : null}
          </h1>
          <TrackDetails page={page} />
        </div>
      </header>

      <div className="flex flex-col gap-1">
        <p>{page.firstName ? t("greeting", { name: page.firstName }) : t("greetingNoName")}</p>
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
        <ListeningPlayer
          token={token}
          sessionId={page.sessionId}
          player={page.player}
          trackName={trackName}
          highlight={
            content.highlightSeconds === null
              ? null
              : {
                  seconds: content.highlightSeconds,
                  label: formatDuration(content.highlightSeconds),
                }
          }
        />
        {page.download === "ready" ? (
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={`/l/${token}/download?${new URLSearchParams({ s: page.sessionId })}`}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("download.button")}
            </a>
            <p className="text-xs text-muted-foreground">{t("download.hint")}</p>
            {page.downloadIsMarked ? (
              <p className="w-full text-sm">{t("download.marked")}</p>
            ) : null}
          </div>
        ) : null}
        {page.soundcloudLink ? (
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={`/l/${token}/soundcloud?${new URLSearchParams({ s: page.sessionId })}`}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline" })}
            >
              {t("openInSoundCloud.button")}
            </a>
            <p className="text-xs text-muted-foreground">{t("openInSoundCloud.hint")}</p>
          </div>
        ) : null}
        {page.download === "needs_feedback" ? (
          <p className="text-sm text-muted-foreground">
            {t("download.locked")}{" "}
            <a
              href="#feedback-heading"
              className="underline underline-offset-4 hover:text-foreground"
            >
              {t("download.lockedLink")}
            </a>
          </p>
        ) : null}
        <WillPlay
          action={submitWillPlayAction.bind(null, token)}
          sessionId={page.sessionId}
          initial={page.feedback?.willPlay ?? null}
          disabled={page.artistPreview}
        />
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
          sessionId={page.sessionId}
          initial={feedbackValues(page.feedback)}
          disabled={page.artistPreview}
        />
      </section>

      <ArtistAbout page={page} />
      <ListenFooter token={token} />
    </ListenShell>
  );
}

async function TrackDetails({ page }: { page: ListeningPage }) {
  const t = await getTranslations("listen.details");
  const { bpm, musicalKey, genre } = page.content;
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
    comment: feedback.comment ?? "",
    creditName: feedback.creditName ?? "",
    ...(feedback.publicCredit ? { publicCredit: "on" } : {}),
  };
}
