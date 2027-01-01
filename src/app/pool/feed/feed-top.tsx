"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { Genre } from "@/server/domain/genres";
import { POOL_ORDERS } from "@/server/domain/pool";
import { keyName } from "@/server/domain/pool-fit";
import { addressOf, type FeedAddress } from "./feed-address";
import { FeedSheet } from "./feed-sheet";
import { FitForm } from "./fit-form";

/** The order, the genre and what fits a set, over the track. */
export function FeedTop({
  view,
  genres,
  offersFit,
}: {
  view: FeedAddress;
  genres: readonly { genre: Genre; tracks: number }[];
  /** Enough tracks say their tempo and key. */
  offersFit: boolean;
}) {
  const t = useTranslations("pool.browse");
  const tFeed = useTranslations("pool.feed");
  const tGenres = useTranslations("genres");
  const [open, setOpen] = useState(false);
  const isTop = view.order === "top";
  const fit = isTop ? null : view.fit;
  // A link may ask for it while few tracks say both: then it can be taken off again.
  const hasFit = offersFit || view.fit !== null;
  const chosen = [
    view.genre && tGenres(view.genre),
    fit?.bpm && tFeed("bpm", { bpm: fit.bpm }),
    fit?.key && keyName(fit.key),
  ].filter(Boolean);
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 px-4 pt-1 *:pointer-events-auto @3xl/feed:px-7 @3xl/feed:pt-3">
      <nav aria-label={t("order")}>
        <ul className="flex gap-3 min-[22.5rem]:gap-4.5 @3xl/feed:gap-7">
          {POOL_ORDERS.map((order) => (
            <li key={order}>
              <Link
                href={addressOf({ ...view, order })}
                aria-current={view.order === order ? "page" : undefined}
                aria-label={t(order)}
                className={cn(
                  "inline-flex min-h-11 items-center border-y-2 border-transparent font-pixel text-sm whitespace-nowrap focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none @3xl/feed:text-base",
                  view.order === order
                    ? "border-b-primary text-foreground"
                    : "text-foreground/80 hover:text-foreground",
                )}
              >
                {order === "ending" ? (
                  <>
                    {/* Four of them and the genre have to fit on a small phone. */}
                    <span className="@3xl/feed:hidden">{t("endingShort")}</span>
                    <span className="@max-3xl/feed:hidden">{t(order)}</span>
                  </>
                ) : (
                  t(order)
                )}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(
          "min-h-11 min-w-0 truncate border border-foreground/20 bg-background/80 px-3 font-pixel text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none @3xl/feed:text-base",
          chosen.length > 0 && "text-primary-ink",
        )}
      >
        {chosen.length > 0 ? chosen.join(" · ") : tFeed(hasFit ? "fit.button" : "genre.button")}
      </button>
      <FeedSheet
        open={open}
        onClose={() => setOpen(false)}
        title={tFeed(hasFit ? "fit.title" : "genre.title")}
      >
        {hasFit ? <h3 className="font-pixel text-base">{t("genres")}</h3> : null}
        <ul className="flex flex-wrap gap-2.5">
          {[{ genre: null, tracks: null }, ...genres].map((one) => (
            <li key={one.genre ?? "all"}>
              <Link
                href={addressOf({ ...view, genre: one.genre })}
                aria-current={view.genre === one.genre ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={cn(
                  "inline-flex min-h-11 items-center gap-2 border bg-background px-3 font-pixel text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  view.genre === one.genre && "border-primary-ink text-primary-ink",
                )}
              >
                {one.genre ? tGenres(one.genre) : t("all")}
                {/* How many of them fit is not known here. */}
                {one.tracks === null || fit ? null : (
                  <span className="text-muted-foreground">{one.tracks}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
        {hasFit ? (
          <div className="flex flex-col gap-4 border-t pt-4">
            <h3 className="font-pixel text-base">{tFeed("fit.heading")}</h3>
            {isTop ? (
              <p className="text-sm">{tFeed("fit.top")}</p>
            ) : (
              <FitForm view={view} onDone={() => setOpen(false)} />
            )}
          </div>
        ) : null}
      </FeedSheet>
    </div>
  );
}
