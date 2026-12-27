"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  BACKDROP_KINDS,
  HEADING_FONTS,
  headingFontValue,
  type BackdropKind,
  type HeadingFont,
} from "@/server/domain/listening-style";
import type { BackdropFileError } from "./backdrop-file";

/** The heading font, each choice written in itself. */
export function FontChoice({
  value,
  onChoose,
  disabled,
}: {
  value: HeadingFont;
  onChoose: (font: HeadingFont) => void;
  disabled: boolean;
}) {
  const t = useTranslations("look.font");
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 font-pixel text-xl">{t("heading")}</legend>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {HEADING_FONTS.map((font) => {
          const id = `look-font-${font}`;
          const checked = value === font;
          return (
            <div key={font} className="flex">
              <input
                id={id}
                type="radio"
                name="look-font"
                value={font}
                checked={checked}
                onChange={() => onChoose(font)}
                className="peer sr-only"
              />
              <label
                htmlFor={id}
                className={cn(
                  "flex w-full cursor-pointer flex-col gap-1 p-3 text-sm peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
                  checked
                    ? "pixel-box-match text-foreground"
                    : "pixel-box border text-muted-foreground",
                )}
              >
                <span
                  aria-hidden
                  className="truncate text-2xl leading-tight text-foreground"
                  style={{ fontFamily: headingFontValue(font) }}
                >
                  {t("sample")}
                </span>
                <span className="flex items-center justify-between gap-2">
                  {t(`names.${font}`)}
                  {checked ? <PixelIcon name="check" className="text-success" /> : null}
                </span>
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/** What lies behind the page: its colour, the track's artwork, or the artist's own picture. */
export function BackdropChoice({
  value,
  onChoose,
  pictureSrc,
  onPicture,
  error,
  disabled,
}: {
  value: BackdropKind;
  onChoose: (kind: BackdropKind) => void;
  /** The picture that would be used: a new one, or the one saved. */
  pictureSrc: string | null;
  onPicture: (file: File) => void;
  error: BackdropFileError | "missing" | null;
  disabled: boolean;
}) {
  const t = useTranslations("look.backdrop");
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 font-pixel text-xl">{t("heading")}</legend>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      <div className="flex flex-col gap-2">
        {BACKDROP_KINDS.map((kind) => {
          const id = `look-backdrop-${kind}`;
          return (
            <div key={kind} className="flex items-start gap-2">
              <input
                id={id}
                type="radio"
                name="look-backdrop"
                value={kind}
                checked={value === kind}
                onChange={() => onChoose(kind)}
                aria-describedby={`${id}-hint`}
                className="mt-1 size-4 shrink-0 accent-primary-ink"
              />
              <label htmlFor={id} className="flex flex-col text-sm pointer-coarse:min-h-11">
                <span className="font-medium">{t(`kinds.${kind}`)}</span>
                <span id={`${id}-hint`} className="text-muted-foreground">
                  {t(`hints.${kind}`)}
                </span>
              </label>
            </div>
          );
        })}
      </div>
      {value === "picture" ? (
        <div className="flex flex-col gap-3">
          {pictureSrc ? (
            // eslint-disable-next-line @next/next/no-img-element -- a blob or same-origin file
            <img
              src={pictureSrc}
              alt={t("pictureAlt")}
              className="aspect-video w-full max-w-xs pixel-box border object-cover"
            />
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={() => fileInput.current?.click()}
          >
            {pictureSrc ? t("change") : t("add")}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            aria-label={t("choose")}
            tabIndex={-1}
            className="sr-only"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) onPicture(file);
            }}
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      ) : null}
    </fieldset>
  );
}
