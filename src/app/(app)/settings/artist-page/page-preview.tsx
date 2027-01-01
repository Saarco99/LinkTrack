"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { pageBody, pageDirection, pageStyles } from "@/components/artist-page/document";
import { pageTextsOf } from "@/components/artist-page/texts";
import { getDirection } from "@/i18n/config";
import { cn } from "@/lib/utils";
import type { ArtistPageView } from "@/server/domain/artist-page/view";

/** The page is written into this, so a letter that is typed does not load it again. */
const EMPTY_PAGE =
  '<!doctype html><html><head><meta name="viewport" content="width=device-width"><style></style></head><body></body></html>';

/**
 * The real page in a frame of its own, written by the same functions as for
 * visitors. No script runs in it, and its links lead nowhere.
 */
export function PagePreview({
  view,
  now,
  title,
  className,
}: {
  view: ArtistPageView;
  now: Date;
  title: string;
  className?: string;
}) {
  const t = useTranslations("artistPage.page");
  const locale = useLocale();
  const frame = useRef<HTMLIFrameElement>(null);
  const page = useMemo(
    () => ({
      dir: pageDirection(view, getDirection(locale)),
      styles: pageStyles(view),
      body: pageBody({ view, texts: pageTextsOf(t, locale), now, booking: null }).toString(),
    }),
    [view, t, locale, now],
  );
  const write = useCallback(() => {
    const inside = frame.current?.contentDocument;
    const styles = inside?.querySelector("style");
    if (!inside || !styles) return;
    inside.documentElement.lang = locale;
    inside.documentElement.dir = page.dir;
    if (styles.textContent !== page.styles) styles.textContent = page.styles;
    const open = [...inside.querySelectorAll("details")].map((row) => row.open);
    inside.body.innerHTML = page.body;
    // What was open stays open while its words change.
    inside.querySelectorAll("details").forEach((row, index) => (row.open = open[index] ?? false));
    // Without an address, a link cannot be followed and takes no stop of the Tab key.
    inside.querySelectorAll("a").forEach((link) => link.removeAttribute("href"));
    inside.querySelectorAll("button").forEach((button) => (button.type = "button"));
  }, [page, locale]);
  useEffect(write, [write]);
  return (
    <iframe
      ref={frame}
      title={title}
      srcDoc={EMPTY_PAGE}
      sandbox="allow-same-origin"
      onLoad={write}
      className={cn("block w-full border-0", className)}
    />
  );
}
