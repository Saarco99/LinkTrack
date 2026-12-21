"use client";

import { useTranslations } from "next-intl";
import { PlayButton } from "@/components/audio/play-button";
import { WaveformCanvas } from "@/components/audio/waveform-canvas";
import { FeedbackForm } from "@/components/listen/feedback-form";
import { TrackHeading } from "@/components/listen/listen-heading";
import {
  ListenFooter,
  ListenGreeting,
  ListenSection,
  ListenShell,
} from "@/components/listen/listen-layout";
import { ListenVisit } from "@/components/listen/listen-visit";
import { LookPart } from "@/components/listen/look-part";
import { MoreFromMeSection } from "@/components/listen/more-from-me";
import { OwnQuestionsForm } from "@/components/listen/own-questions-form";
import { WillPlay } from "@/components/listen/will-play";
import { cn } from "@/lib/utils";
import type { LookColors, ShownLogo } from "@/server/domain/listening-look";
import type { BackdropKind, HeadingFont } from "@/server/domain/listening-style";
import type { MoreFromMe } from "@/server/domain/more-from-me";
import type { OwnQuestion } from "@/server/domain/own-questions";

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
  questions: readonly OwnQuestion[];
  moreFromMe: MoreFromMe;
}

/**
 * The listening page itself, at the size of a phone: the same parts recipients
 * see, with a made-up track. Nothing in it can be pressed; it only scrolls.
 */
export function LookPreview({
  look,
  logo,
  artist,
  extras,
}: {
  look: LookColors;
  logo: ShownLogo | null;
  artist: { name: string; pictureId: string | null };
  extras: PreviewExtras;
}) {
  const t = useTranslations("listen");
  const tPreview = useTranslations("look.preview");
  const backdrop = extras.backdrop === "plain" ? null : extras.backdrop;
  return (
    <div
      role="group"
      aria-label={tPreview("label")}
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
          <div aria-hidden className="absolute inset-0 -z-10 overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element -- a blob or same-origin file */}
            <img src={extras.pictureSrc} alt="" className="size-full object-cover" />
            <div className="absolute inset-0 bg-background opacity-(--backdrop-tint)" />
          </div>
        ) : null}
        <div inert className="flex flex-1 flex-col">
          <ListenShell as="div">
            <ListenVisit sessionId="preview">
              <TrackHeading
                artist={{
                  name: artist.name,
                  profileName: artist.name,
                  pictureId: artist.pictureId,
                  logo,
                }}
                track={{
                  title: tPreview("track"),
                  version: tPreview("version"),
                  bpm: 124,
                  musicalKey: "8A",
                  genre: null,
                }}
                artwork={null}
              />
              <ListenGreeting firstName={tPreview("recipient")} isRelease={false} />
              <ListenSection id="preview-player" title={t("player.heading")}>
                <PreviewPlayer look={look} />
                <WillPlay action={keep} initial="maybe" disabled={false} />
              </ListenSection>
              <ListenSection
                id="preview-feedback"
                title={t("feedback.heading")}
                description={t("feedback.description")}
              >
                <FeedbackForm action={keep} initial={{ rating: "5" }} disabled={false} />
              </ListenSection>
              {extras.questions.length > 0 ? (
                <ListenSection
                  id="preview-own-questions"
                  title={t("ownQuestions.heading")}
                  description={t("ownQuestions.description")}
                >
                  <OwnQuestionsForm
                    // Typing a question draws the form again with its new words.
                    key={JSON.stringify(extras.questions)}
                    questions={extras.questions}
                    action={keep}
                    initial={{}}
                    disabled={false}
                  />
                </ListenSection>
              ) : null}
            </ListenVisit>
            <MoreFromMeSection links={extras.moreFromMe} artistName={artist.name} />
            <ListenFooter token="preview" />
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
