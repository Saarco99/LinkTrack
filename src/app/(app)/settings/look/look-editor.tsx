"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { HoldButton } from "@/components/hold-button";
import { ArtistLogo } from "@/components/listen/artist-logo";
import { LookPart } from "@/components/listen/look-part";
import { PixelIcon } from "@/components/pixel/icons";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { isHexColor } from "@/server/domain/color";
import { withHttps } from "@/server/domain/artist-profile";
import {
  LINKTRACK_LOOK,
  LOOK_BACKGROUNDS,
  lookOf,
  READY_LOOKS,
  shownLogoOf,
  type LookColors,
  type SavedLook,
  type ShownLogo,
} from "@/server/domain/listening-look";
import {
  artistBackdropPath,
  DEFAULT_STYLE,
  type BackdropKind,
  type HeadingFont,
} from "@/server/domain/listening-style";
import type { MoreFromMe } from "@/server/domain/more-from-me";
import type { OwnQuestion } from "@/server/domain/own-questions";
import { extrasSchema, type SavedExtras } from "@/server/domain/page-extras";
import { removeLookAction, saveLookAction, type SaveLookAnswer } from "./actions";
import { readBackdrop, type BackdropFileError, type PickedBackdrop } from "./backdrop-file";
import {
  MoreFromMeEditor,
  QuestionsEditor,
  type DraftMoreFromMe,
  type ExtrasErrors,
} from "./extras-editor";
import { readLogo, type LogoFileError, type PickedLogo } from "./logo-file";
import { LookPreview, LookSample } from "./look-preview";
import { BackdropChoice, FontChoice } from "./style-editor";

type SaveError = Exclude<SaveLookAnswer, { ok: true }>["error"] | "check";

/** What happens to the logo at the next save. */
type LogoDraft =
  { change: "keep" } | { change: "remove" } | { change: "replace"; logo: PickedLogo };

const KEEP: LogoDraft = { change: "keep" };

const draftOf = ({ moreFromMe }: SavedExtras): DraftMoreFromMe => ({
  pressKit: moreFromMe.pressKit ?? "",
  released: moreFromMe.released,
});

/** What the preview can show of links still being typed: only the ones that can be links. */
function previewLinks({ pressKit, released }: DraftMoreFromMe): MoreFromMe {
  const https = (url: string) => {
    const full = withHttps(url.trim());
    return full.startsWith("https://") && URL.canParse(full) ? full : null;
  };
  return {
    pressKit: https(pressKit),
    released: released.flatMap(({ title, url }) => {
      const link = https(url);
      return title.trim() && link ? [{ title: title.trim(), url: link }] : [];
    }),
  };
}

/** The same rules the server uses, as field path → error code. */
function extrasErrorsOf(questions: OwnQuestion[], links: DraftMoreFromMe): ExtrasErrors {
  const parsed = extrasSchema.safeParse({ questions, moreFromMe: links });
  if (parsed.success) return {};
  const errors: ExtrasErrors = {};
  for (const issue of parsed.error.issues) errors[issue.path.join(".")] ??= issue.message;
  return errors;
}
export function LookEditor({
  saved,
  savedExtras,
  included,
  planName,
  artist,
}: {
  saved: SavedLook | null;
  /** The questions and links saved, whether or not the plan shows them. */
  savedExtras: SavedExtras;
  /** The artist's plan shows their own look. */
  included: boolean;
  /** The lowest plan that does. */
  planName: string;
  artist: { name: string; pictureId: string | null };
}) {
  const t = useTranslations("look");
  const fileInput = useRef<HTMLInputElement>(null);
  const planNote = useRef<HTMLDivElement>(null);
  const [colors, setColors] = useState<LookColors>(saved ?? LINKTRACK_LOOK);
  const [logoDraft, setLogoDraft] = useState<LogoDraft>(KEEP);
  const [logoError, setLogoError] = useState<LogoFileError | null>(null);
  const [saveError, setSaveError] = useState<SaveError | "failed" | null>(null);
  const [notice, setNotice] = useState<"saved" | "removed" | "removeHint" | null>(null);
  const savedStyle = saved?.style ?? DEFAULT_STYLE;
  const [font, setFont] = useState<HeadingFont>(savedStyle.font);
  const [backdrop, setBackdrop] = useState<BackdropKind>(savedStyle.backdrop.kind);
  const [picture, setPicture] = useState<PickedBackdrop | null>(null);
  const [pictureError, setPictureError] = useState<BackdropFileError | "missing" | null>(null);
  const [questions, setQuestions] = useState<OwnQuestion[]>(savedExtras.questions);
  const [links, setLinks] = useState<DraftMoreFromMe>(draftOf(savedExtras));
  const [extrasErrors, setExtrasErrors] = useState<ExtrasErrors>({});
  const [saving, startSaving] = useTransition();
  const [removing, startRemoving] = useTransition();
  const busy = saving || removing;

  // The preview's picture of a new logo lives as long as the draft does.
  const draftSrc = logoDraft.change === "replace" ? logoDraft.logo.src : null;
  useEffect(() => (draftSrc ? () => URL.revokeObjectURL(draftSrc) : undefined), [draftSrc]);
  const pictureDraftSrc = picture?.src ?? null;
  useEffect(
    () => (pictureDraftSrc ? () => URL.revokeObjectURL(pictureDraftSrc) : undefined),
    [pictureDraftSrc],
  );
  const pictureSrc =
    pictureDraftSrc ??
    (savedStyle.backdrop.kind === "picture"
      ? artistBackdropPath(savedStyle.backdrop.picture.id)
      : null);

  const logo: ShownLogo | null =
    logoDraft.change === "replace"
      ? { ...logoDraft.logo, background: colors.background }
      : logoDraft.change === "keep" && saved
        ? shownLogoOf({ ...saved, ...colors })
        : null;

  const edit = () => {
    setNotice(null);
    setSaveError(null);
  };
  const choose = (next: Partial<LookColors>) => {
    edit();
    setColors((current) => ({ accent: current.accent, background: current.background, ...next }));
  };
  const chooseLogo = async (file: File) => {
    edit();
    setLogoError(null);
    const read = await readLogo(file);
    if (read.ok) setLogoDraft({ change: "replace", logo: read.logo });
    else setLogoError(read.error);
  };
  const choosePicture = async (file: File) => {
    edit();
    setPictureError(null);
    const read = await readBackdrop(file);
    if (read.ok) setPicture(read.picture);
    else setPictureError(read.error);
  };
  const startOver = () => {
    setColors(LINKTRACK_LOOK);
    setLogoDraft(KEEP);
    setLogoError(null);
    setFont(DEFAULT_STYLE.font);
    setBackdrop(DEFAULT_STYLE.backdrop.kind);
    setPicture(null);
    setPictureError(null);
  };

  const save = () => {
    edit();
    const errors = extrasErrorsOf(questions, links);
    setExtrasErrors(errors);
    const pictureMissing = backdrop === "picture" && pictureSrc === null;
    if (pictureMissing) setPictureError("missing");
    if (Object.keys(errors).length > 0 || pictureMissing) {
      setSaveError("check");
      return;
    }
    const form = new FormData();
    form.set("headingFont", font);
    form.set("backdrop", backdrop);
    form.set("backdropChange", picture && backdrop === "picture" ? "replace" : "keep");
    if (picture && backdrop === "picture") form.set("backdropPicture", picture.blob);
    form.set("extras", JSON.stringify({ questions, moreFromMe: links }));
    form.set("accent", colors.accent);
    form.set("background", colors.background);
    form.set("logoChange", logoDraft.change);
    if (logoDraft.change === "replace") {
      form.set("logo", logoDraft.logo.blob);
      form.set("logoTone", logoDraft.logo.tone);
    }
    startSaving(async () => {
      const answer = await saveLookAction(form).catch(() => ({
        ok: false as const,
        error: "failed" as const,
      }));
      if (!answer.ok) {
        setSaveError(answer.error);
        return;
      }
      setLogoDraft(KEEP);
      setNotice("saved");
    });
  };
  const planNeeded = saveError === "plan_needed";
  useEffect(() => {
    if (planNeeded) planNote.current?.focus();
  }, [planNeeded]);

  const { changes } = lookOf(colors);
  const shade = () => {
    if (changes.text === "same") return t("shade.same");
    const way = changes.text === "lighter" ? "lighter" : "darker";
    return t(changes.button === "same" ? `shade.text.${way}` : `shade.all.${way}`);
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start">
      <section
        aria-labelledby="look-preview"
        className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-8 lg:order-last"
      >
        <h2 id="look-preview" className="font-pixel text-xl">
          {t("preview.heading")}
        </h2>
        <LookPreview
          look={colors}
          logo={logo}
          artist={artist}
          extras={{
            font,
            backdrop,
            pictureSrc,
            questions: questions.filter((question) => question.text.trim() !== ""),
            moreFromMe: previewLinks(links),
          }}
        />
      </section>

      <div className="flex min-w-0 flex-col gap-8">
        {included ? null : (
          <p className="text-sm text-muted-foreground">
            {saved ? t("keptForLater", { plan: planName }) : t("tryItOut", { plan: planName })}
          </p>
        )}

        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
          <legend className="mb-3 font-pixel text-xl">{t("ready.heading")}</legend>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {READY_LOOKS.map(({ id, ...look }) => {
              const chosen = colors.accent === look.accent && colors.background === look.background;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => choose(look)}
                  className={cn(
                    "flex flex-col outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    chosen ? "pixel-box-lit" : "pixel-box border",
                  )}
                >
                  <ReadyLook look={look} />
                  <span className="flex items-center justify-between gap-2 px-3 py-2 font-pixel text-sm">
                    {t(`ready.${id}`)}
                    {chosen ? <PixelIcon name="check" className="text-success" /> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-5">
          <legend className="mb-3 font-pixel text-xl">{t("own.heading")}</legend>
          <div className="flex flex-col gap-3">
            <span id="look-background" className="text-sm font-medium">
              {t("own.background")}
            </span>
            <div
              role="radiogroup"
              aria-labelledby="look-background"
              className="grid grid-cols-3 gap-3 sm:grid-cols-6"
            >
              {LOOK_BACKGROUNDS.map((background) => (
                <BackgroundChoice
                  key={background}
                  value={background}
                  label={t(`own.backgrounds.${background}`)}
                  color={lookOf({ ...colors, background }).palette.background}
                  checked={colors.background === background}
                  onChoose={() => choose({ background })}
                />
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="look-accent">{t("own.accent")}</Label>
            <div className="flex items-center gap-3">
              <input
                id="look-accent"
                type="color"
                value={colors.accent}
                aria-describedby="look-shade"
                onChange={(event) => {
                  const accent = event.currentTarget.value.toLowerCase();
                  if (isHexColor(accent)) choose({ accent });
                }}
                className="h-11 w-20 cursor-pointer pixel-box border bg-transparent p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              />
              <span className="text-sm text-muted-foreground">{t("own.accentHint")}</span>
            </div>
            <LookSample look={colors} className="mt-2 lg:hidden" />
            <p id="look-shade" role="status" className="text-sm">
              {shade()}
            </p>
          </div>
        </fieldset>

        <section aria-labelledby="look-logo" className="flex flex-col gap-3">
          <h2 id="look-logo" className="font-pixel text-xl">
            {t("logo.heading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("logo.hint")}</p>
          {logo ? (
            <LookPart look={colors} className="flex pixel-box border p-5">
              <ArtistLogo logo={logo} artistName={artist.name} />
            </LookPart>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
            >
              {logo ? t("logo.change") : t("logo.add")}
            </Button>
            {logo ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  edit();
                  setLogoError(null);
                  setLogoDraft(saved?.logo ? { change: "remove" } : KEEP);
                }}
              >
                {t("logo.remove")}
              </Button>
            ) : null}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/webp,image/jpeg,image/*"
            aria-label={t("logo.choose")}
            tabIndex={-1}
            className="sr-only"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void chooseLogo(file);
            }}
          />
          {logoError ? (
            <p role="alert" className="text-sm text-destructive">
              {t(`logo.errors.${logoError}`)}
            </p>
          ) : null}
        </section>

        <FontChoice
          value={font}
          disabled={busy}
          onChoose={(next) => {
            edit();
            setFont(next);
          }}
        />

        <BackdropChoice
          value={backdrop}
          disabled={busy}
          pictureSrc={pictureSrc}
          error={pictureError}
          onChoose={(next) => {
            edit();
            setPictureError(null);
            setBackdrop(next);
          }}
          onPicture={(file) => void choosePicture(file)}
        />

        <QuestionsEditor
          questions={questions}
          errors={extrasErrors}
          disabled={busy}
          onChange={(next) => {
            edit();
            setExtrasErrors({});
            setQuestions(next);
          }}
        />

        <MoreFromMeEditor
          value={links}
          errors={extrasErrors}
          disabled={busy}
          onChange={(next) => {
            edit();
            setExtrasErrors({});
            setLinks(next);
          }}
        />

        <div className="flex flex-col gap-4 border-t border-border pt-6">
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="lg" pending={saving} disabled={busy} onClick={save}>
              {saving ? t("saving") : t("save")}
            </Button>
            {saved ? (
              <HoldButton
                variant="ghost"
                pending={removing}
                disabled={busy}
                hint={t("back.hint")}
                question={t("back.confirm")}
                onShortPress={() => setNotice("removeHint")}
                onHold={() => {
                  edit();
                  startRemoving(async () => {
                    await removeLookAction();
                    startOver();
                    setNotice("removed");
                  });
                }}
              >
                {t("back.button")}
              </HoldButton>
            ) : (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  edit();
                  startOver();
                }}
              >
                {t("back.button")}
              </Button>
            )}
          </div>
          <p role="status" className="text-sm text-muted-foreground empty:hidden">
            {notice === "saved" ? (
              <span className="text-success">{t("saved")}</span>
            ) : notice === "removed" ? (
              t("back.done")
            ) : notice === "removeHint" ? (
              t("back.hint")
            ) : null}
          </p>
          {planNeeded ? (
            <div
              ref={planNote}
              tabIndex={-1}
              role="group"
              aria-labelledby="look-plan-title"
              className="flex animate-rise flex-col gap-3 pixel-box border bg-card p-5 outline-none"
            >
              <h2 id="look-plan-title" className="font-pixel text-xl">
                {t("plan.title", { plan: planName })}
              </h2>
              <p className="text-sm">{t("plan.body", { plan: planName })}</p>
              <Link
                href="/settings/plan"
                className={buttonVariants({ variant: "outline", className: "self-start" })}
              >
                {t("plan.link")}
              </Link>
            </div>
          ) : saveError ? (
            <p role="alert" className="text-sm text-destructive">
              {t(
                saveError === "logo_invalid" ||
                  saveError === "backdrop_invalid" ||
                  saveError === "check"
                  ? `errors.${saveError}`
                  : "errors.failed",
              )}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** A listening page in miniature: its title, its player and its button. */
function ReadyLook({ look }: { look: LookColors }) {
  return (
    <LookPart look={look} className="flex flex-col gap-2 p-3 text-start">
      <span aria-hidden className="font-pixel text-lg leading-none text-primary-ink">
        Aa
      </span>
      <span aria-hidden className="flex h-5 items-center gap-1.5">
        <span className="size-5 shrink-0 bg-primary" />
        <span className="h-2 w-2/5 bg-waveform-played" />
        <span className="h-2 flex-1 bg-muted" />
      </span>
    </LookPart>
  );
}

function BackgroundChoice({
  value,
  label,
  color,
  checked,
  onChoose,
}: {
  value: string;
  label: ReactNode;
  color: string;
  checked: boolean;
  onChoose: () => void;
}) {
  const id = `look-background-${value}`;
  return (
    <div className="flex">
      <input
        id={id}
        type="radio"
        name="look-background"
        value={value}
        checked={checked}
        onChange={onChoose}
        className="peer sr-only"
      />
      <label
        htmlFor={id}
        className={cn(
          "flex w-full cursor-pointer flex-col items-center gap-2 p-2 text-sm peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
          checked ? "pixel-box-match text-foreground" : "pixel-box border text-muted-foreground",
        )}
      >
        <span aria-hidden className="h-8 w-full border" style={{ backgroundColor: color }} />
        {label}
      </label>
    </div>
  );
}
