"use client";

import { useTranslations } from "next-intl";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { ACCENTS, PAGE_LOOKS, type PageLook } from "@/server/domain/artist-page/looks";
import type { ArtistPageView } from "@/server/domain/artist-page/view";
import { isHexColor, type HexColor } from "@/server/domain/color";
import { PagePreview } from "./page-preview";

const COLOUR_NAMES = {
  "#ff5a36": "orange",
  "#ffd166": "yellow",
  "#63e0c4": "mint",
  "#ff8fb8": "pink",
  "#f4f1ec": "white",
} as const satisfies Record<(typeof ACCENTS)[number], string>;

/** The look and the colour of the page. Every choice shows at once in the preview. */
export function LookTab({
  view,
  now,
  onLook,
  onAccent,
}: {
  view: ArtistPageView;
  now: Date;
  onLook: (look: PageLook) => void;
  onAccent: (accent: HexColor) => void;
}) {
  const t = useTranslations("artistPage.look");
  const isOwn = !(ACCENTS as readonly string[]).includes(view.accent);
  return (
    <div className="flex flex-col gap-8">
      <fieldset className="min-w-0">
        <legend className="mb-3 font-pixel text-xl">{t("heading")}</legend>
        <div className="grid max-w-md grid-cols-2 gap-4">
          {PAGE_LOOKS.map((look) => (
            <div key={look} className="min-w-0">
              <input
                id={`look-${look}`}
                type="radio"
                name="look"
                value={look}
                checked={view.look === look}
                onChange={() => onLook(look)}
                className="peer sr-only"
              />
              <label
                htmlFor={`look-${look}`}
                className={cn(
                  "flex cursor-pointer flex-col peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
                  view.look === look ? "pixel-box-lit" : "pixel-box border",
                )}
              >
                {/* The page at less than half its size, and only to look at. */}
                <span aria-hidden inert className="relative block h-52 overflow-hidden">
                  <span className="absolute start-0 top-0 block h-[200%] w-[200%] origin-top-left scale-50 rtl:origin-top-right">
                    <PagePreview view={{ ...view, look }} now={now} title="" className="h-full" />
                  </span>
                </span>
                <span className="flex flex-col gap-1 border-t border-border px-3 py-2">
                  <span className="font-pixel text-sm">{t(`looks.${look}.name`)}</span>
                  <span className="text-xs text-muted-foreground">{t(`looks.${look}.hint`)}</span>
                </span>
              </label>
            </div>
          ))}
        </div>
      </fieldset>
      <fieldset className="min-w-0">
        <legend className="mb-3 font-pixel text-xl">{t("colour")}</legend>
        <p id="accent-hint" className="mb-3 text-sm text-muted-foreground">
          {t("colourHint")}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {ACCENTS.map((accent, index) => (
            <span key={accent} className="flex">
              <input
                id={`accent-${index}`}
                type="radio"
                name="accent"
                checked={view.accent === accent}
                onChange={() => onAccent(accent)}
                aria-describedby="accent-hint"
                className="peer sr-only"
              />
              <label
                htmlFor={`accent-${index}`}
                className={cn(
                  "size-11 cursor-pointer peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
                  view.accent === accent ? "pixel-box-lit" : "pixel-box border",
                )}
                style={{ backgroundColor: accent }}
              >
                <span className="sr-only">{t(`colours.${COLOUR_NAMES[accent]}`)}</span>
              </label>
            </span>
          ))}
          <div className="flex items-center gap-2">
            <input
              id="own-accent"
              type="color"
              value={view.accent}
              onChange={(event) => {
                const accent = event.currentTarget.value.toLowerCase();
                if (isHexColor(accent)) onAccent(accent);
              }}
              className={cn(
                "h-11 w-16 cursor-pointer bg-transparent p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                isOwn ? "pixel-box-lit" : "pixel-box border",
              )}
            />
            <Label htmlFor="own-accent">{t("ownColour")}</Label>
          </div>
        </div>
      </fieldset>
    </div>
  );
}
