"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useListenVisit } from "./listen-visit";

export interface OutNowButton {
  /** The button's place, from 1: what a press reports. */
  store: number;
  /** Null: the page's word for "Listen". */
  label: string | null;
  url: string;
}

function post(url: string, body: object, final: boolean) {
  const text = JSON.stringify(body);
  // text/plain keeps it a simple request, like the listening beacons.
  if (final && navigator.sendBeacon(url, new Blob([text], { type: "text/plain" }))) return;
  void fetch(url, {
    method: "POST",
    body: text,
    keepalive: true,
    headers: { "content-type": "text/plain" },
  }).catch(() => undefined);
}

/**
 * The store buttons of an "Out now" page. Each is a plain link to the
 * store: no logo, no script or tracker from it (design call 3). The page
 * reports its view once the tab is visible, and a press reports which
 * button, first-party and only to count (`/l/{token}/out`); the link works
 * the same whether that report arrives or not.
 */
export function OutNowButtons({
  basePath,
  buttons,
}: {
  basePath: string;
  buttons: OutNowButton[];
}) {
  const t = useTranslations("listen.outNow");
  const sid = useListenVisit();
  const viewed = useRef(false);

  useEffect(() => {
    function reportView() {
      if (viewed.current || document.visibilityState !== "visible") return;
      viewed.current = true;
      post(
        `${basePath}/beacon`,
        { sid, visible: true, events: ["page_view"], listenedMs: 0 },
        false,
      );
    }
    reportView();
    document.addEventListener("visibilitychange", reportView);
    return () => document.removeEventListener("visibilitychange", reportView);
  }, [basePath, sid]);

  return (
    <ul className="flex flex-col gap-3" aria-label={t("buttonsLabel")}>
      {buttons.map((button) => (
        <li key={button.store}>
          <a
            href={button.url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className={cn(buttonVariants({ size: "lg" }), "w-full justify-center")}
            onClick={() =>
              post(
                `${basePath}/out`,
                { sid, visible: document.visibilityState === "visible", store: button.store },
                true,
              )
            }
          >
            {button.label ?? t("listen")}
            <span className="sr-only"> {t("opensNewTab")}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * A track that is out, on a page of several tracks (a release, a catalog):
 * plain links to where it is, with no store logo or script. Presses are not
 * counted there; only a single track's Out now page counts them.
 */
export function OutNowLinks({ name, links }: { name: string; links: readonly OutNowButton[] }) {
  const t = useTranslations("listen.outNow");
  return (
    <div className="flex flex-col gap-2">
      <p className="font-pixel text-sm text-primary">{t("banner")}</p>
      <ul className="flex flex-wrap gap-2" aria-label={t("buttonsFor", { track: name })}>
        {links.map((link) => (
          <li key={link.store}>
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className={buttonVariants({ variant: "outline" })}
            >
              {link.label ?? t("listen")}
              <span className="sr-only"> {t("opensNewTab")}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
