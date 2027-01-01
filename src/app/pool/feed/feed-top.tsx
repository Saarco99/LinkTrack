"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { Genre } from "@/server/domain/genres";
import { POOL_ORDERS, type PoolOrder } from "@/server/domain/pool";
import { FeedSheet } from "./feed-sheet";

export interface FeedAddress {
  order: PoolOrder;
  genre: Genre | null;
}

export function addressOf({ order, genre }: FeedAddress): string {
  const query = new URLSearchParams();
  if (genre) query.set("genre", genre);
  if (order !== POOL_ORDERS[0]) query.set("order", order);
  return query.size > 0 ? `/pool?${query}` : "/pool";
}

/** The order and the genre, over the track. */
export function FeedTop({
  view,
  genres,
}: {
  view: FeedAddress;
  genres: readonly { genre: Genre; tracks: number }[];
}) {
  const t = useTranslations("pool.browse");
  const tFeed = useTranslations("pool.feed");
  const tGenres = useTranslations("genres");
  const [open, setOpen] = useState(false);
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
          view.genre && "text-primary-ink",
        )}
      >
        {view.genre ? tGenres(view.genre) : tFeed("genre.button")}
      </button>
      <FeedSheet open={open} onClose={() => setOpen(false)} title={tFeed("genre.title")}>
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
                {one.tracks === null ? null : (
                  <span className="text-muted-foreground">{one.tracks}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </FeedSheet>
    </div>
  );
}
