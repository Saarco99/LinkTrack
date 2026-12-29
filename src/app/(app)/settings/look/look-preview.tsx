"use client";

import { useTranslations } from "next-intl";
import { PlayButton } from "@/components/audio/play-button";
import { WaveformCanvas } from "@/components/audio/waveform-canvas";
import { FeedbackForm } from "@/components/listen/feedback-form";
import { ListenBackdrop } from "@/components/listen/listen-backdrop";
import { aboutWithout, ArtistAbout, type AboutArtist } from "@/components/listen/artist-about";
import { TrackHeading, type HeadingTrack } from "@/components/listen/listen-heading";
import {
  ListenFooter,
  ListenGreeting,
  ListenSection,
  ListenShell,
} from "@/components/listen/listen-layout";
import { ListenVisit } from "@/components/listen/listen-visit";
import { LookPart } from "@/components/listen/look-part";
import { OwnQuestions } from "@/components/listen/own-questions";
import { PageWordsProvider } from "@/components/listen/page-words";
import { WillPlay } from "@/components/listen/will-play";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { LookColors, ShownLogo } from "@/server/domain/listening-look";
import type { BackdropKind, HeadingFont } from "@/server/domain/listening-style";
import { buttonQuestionsOf, isWritten, type PageQuestion } from "@/server/domain/page-questions";
import type { PagePart, ShownPageWords } from "@/server/domain/page-versions";

/** A made-up track: a quiet start, a build, a break and a drop. */
const PEAKS = Array.from({ length: 400 }, (_, index) => {
  const at = index / 400;
  const part = at < 0.15 ? 0.35 : at < 0.45 ? 0.75 : at < 0.58 ? 0.3 : 0.95;
  const beat = 1 - (index % 8) / 14;
  return part * (0.35 + 0.65 * beat * Math.abs(Math.cos(index * 0.31)));
});
const PLAYED = 0.4;

/** What the preview shows besides the colours and the logo. */
export interface PreviewExtras {
  font: HeadingFont;
  backdrop: BackdropKind;
  /** The picture for a "picture" background: a new one or the one saved. */
  pictureSrc: string | null;
  /** The artist's words that pass the rules; the rest keep the page's own. */
  words: ShownPageWords;
  /** Whether it asks "Will you play it?"; the normal page does. */
  asksWillPlay?: boolean;
  /** The artist's own questions, which only a page version has. */
  questions?: readonly PageQuestion[];
  /** What a page version leaves out. */
  hides?: readonly PagePart[];
  /** The end of the page, and the best moment as "2:15", where they matter for the choice. */
  about?: AboutArtist;
  highlight?: string | null;
}

/**
 * The listening page itself, at the size of a phone: the same parts recipients
 * see, with a made-up track and person unless they are given. Nothing in it can be pressed; it only scrolls.
 */
export function LookPreview({
  look,
  logo,
  artist,
  extras,
  track,
  recipient,
  label,
}: {
  look: LookColors;
  logo: ShownLogo | null;
  artist: { name: string; pictureId: string | null };
  extras: PreviewExtras;
  track?: HeadingTrack;
  /** The first name in the greeting; null: a greeting without a name. */
  recipient?: string | null;
  /** What the preview is called; the settings call it theirs. */
  label?: string;
}) {
  const t = useTranslations("listen");
  const tPreview = useTranslations("look.preview");
  const { asksWillPlay = true, questions = [], hides = [], about, highlight } = extras;
  const backdrop = extras.backdrop === "plain" ? null : extras.backdrop;
  return (
    <div
      role="group"
      aria-label={label ?? tPreview("label")}
      // It scrolls, so it can be reached with the keyboard too.
      tabIndex={0}
      className="h-[min(34rem,70svh)] w-full overflow-y-auto overscroll-contain pixel-box border outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:h-160"
    >
      <LookPart
        look={look}
        style={{ font: extras.font, backdrop: backdrop !== null }}
        className="relative isolate flex min-h-full flex-col"
      >
        {backdrop === "artwork" ? (
          // The made-up track has no artwork: blurred colours stand in for it.
          <div
            aria-hidden
            className="absolute inset-0 -z-10 overflow-hidden bg-linear-to-br from-primary via-background to-success"
          >
            <div className="absolute inset-0 bg-background opacity-(--backdrop-tint)" />
          </div>
        ) : backdrop === "picture" && extras.pictureSrc ? (
          <ListenBackdrop src={extras.pictureSrc} blur={false} position="absolute" />
        ) : null}
        <div inert className="flex flex-1 flex-col">
          <ListenShell as="div">
            <ListenVisit sessionId="preview">
              <PageWordsProvider words={extras.words}>
                <TrackHeading
                  artist={{
                    name: artist.name,
                    profileName: artist.name,
                    pictureId: hides.includes("about") ? null : artist.pictureId,
                    logo,
                  }}
                  track={
                    track ?? {
                      title: tPreview("track"),
                      version: tPreview("version"),
                      bpm: 124,
                      musicalKey: "8A",
                      genre: null,
                    }
                  }
                  artwork={null}
                />
                <ListenGreeting
                  firstName={recipient === undefined ? tPreview("recipient") : recipient}
                  isRelease={false}
                  opening={extras.words.opening}
                />
                <ListenSection id="preview-player" title={t("player.heading")}>
                  <PreviewPlayer look={look} />
                  {highlight && !hides.includes("highlight") ? (
                    <div>
                      <Button type="button" variant="outline">
                        {t("player.bestMoment", { time: highlight })}
                      </Button>
                    </div>
                  ) : null}
                  {asksWillPlay ? (
                    <WillPlay action={keep} initial="maybe" disabled={false} />
                  ) : null}
                  <OwnQuestions
                    action={keep}
                    questions={buttonQuestionsOf(questions, [])}
                    disabled={false}
                  />
                </ListenSection>
                <ListenSection
                  id="preview-feedback"
                  title={extras.words.feedbackHeading ?? t("feedback.heading")}
                  description={t("feedback.description")}
                >
                  <FeedbackForm
                    action={keep}
                    initial={{ rating: "5" }}
                    questions={questions
                      .filter(isWritten)
                      .map(({ text }) => ({ text, answer: null }))}
                    disabled={false}
                  />
                </ListenSection>
              </PageWordsProvider>
            </ListenVisit>
            {about ? <ArtistAbout {...aboutWithout(about, hides)} /> : null}
            <ListenFooter basePath="/l/preview" />
          </ListenShell>
        </div>
      </LookPart>
    </div>
  );
}

/**
 * On a phone the preview is out of sight while a colour is chosen, so a piece
 * of the player stands next to the choice. A repeat, so it is not read out.
 */
export function LookSample({ look, className }: { look: LookColors; className?: string }) {
  return (
    <LookPart look={look} className={cn("pixel-box border p-4", className)}>
      <div aria-hidden inert>
        <PreviewPlayer look={look} />
      </div>
    </LookPart>
  );
}

function PreviewPlayer({ look }: { look: LookColors }) {
  const t = useTranslations("player");
  const tPreview = useTranslations("look.preview");
  return (
    <div className="flex items-center gap-3">
      <PlayButton label={t("pause", { track: tPreview("track") })} playing />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <WaveformCanvas
          // It reads its colours when it draws, so a new look draws a new one.
          key={`${look.background}${look.accent}`}
          peaks={PEAKS}
          progress={PLAYED}
          hover={null}
          className="h-20"
        />
        <div className="flex justify-between font-pixel text-xs text-muted-foreground tabular-nums">
          <span>2:36</span>
          <span>6:30</span>
        </div>
      </div>
    </div>
  );
}

/** The preview's forms lead nowhere. */
const keep = <State,>(state: State) => Promise.resolve(state);
