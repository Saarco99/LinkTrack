"use client";

import { useTranslations } from "next-intl";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { barHeights, formatPlayTime } from "@/server/domain/audio";
import type { HeatMap, HeatMapBin } from "@/server/domain/listening/heat-map";

/** Colour steps by the share of listeners who heard a part (0 = nobody). */
const HEAT_CLASSES = ["bg-heat-0", "bg-heat-1", "bg-heat-2", "bg-heat-3", "bg-heat-4"] as const;

function heatLevel(bin: HeatMapBin, listeners: number): number {
  if (bin.listeners === 0 || listeners === 0) return 0;
  return Math.min(4, Math.ceil((bin.listeners / listeners) * 4));
}

/** Bars without a waveform still show the colours clearly. */
const FLAT_BAR = 0.7;

export function ListeningHeatMap({
  map,
  peaks,
  trackTitle,
  description,
  inset = false,
}: {
  map: HeatMap;
  peaks: readonly number[] | null;
  trackTitle: string;
  description: string;
  /** Line the strip up with the waveform of a player above it (past its play button). */
  inset?: boolean;
}) {
  const t = useTranslations("heatMap");

  if (map.kind !== "ready") {
    return (
      <p className="text-sm text-muted-foreground">
        {map.kind === "no_length"
          ? t("noLength")
          : t("notEnough", { needed: map.needed, listeners: map.listeners })}
        {map.kind === "not_enough" && map.leftOut > 0
          ? ` ${t("leftOut", { count: map.leftOut })}`
          : null}
      </p>
    );
  }
  return (
    <ReadyHeatMap
      map={map}
      peaks={peaks}
      trackTitle={trackTitle}
      description={description}
      inset={inset}
    />
  );
}

function ReadyHeatMap({
  map,
  peaks,
  trackTitle,
  description,
  inset,
}: {
  map: Extract<HeatMap, { kind: "ready" }>;
  peaks: readonly number[] | null;
  trackTitle: string;
  description: string;
  inset: boolean;
}) {
  const t = useTranslations("heatMap");
  const [active, setActive] = useState<number | null>(null);
  const heights = peaks === null ? null : barHeights(peaks, map.bins.length);
  const last = map.bins.length - 1;

  const readout = (index: number) => {
    const bin = map.bins[index];
    if (!bin) return "";
    const values = {
      time: formatPlayTime(bin.startMs),
      heard: bin.listeners,
      listeners: map.listeners,
      replayers: bin.replayers,
    };
    return bin.replayers > 0 ? t("readoutReplayed", values) : t("readout", values);
  };

  const indexAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return 0;
    const fraction = (event.clientX - box.left) / box.width;
    // Logical direction: in RTL the track starts at the right.
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const at = Math.min(1, Math.max(0, rtl ? 1 - fraction : fraction));
    return Math.min(last, Math.floor(at * map.bins.length));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const current = active ?? 0;
    const moves: Record<string, number> = {
      [rtl ? "ArrowLeft" : "ArrowRight"]: current + 1,
      [rtl ? "ArrowRight" : "ArrowLeft"]: current - 1,
      ArrowUp: current + 1,
      ArrowDown: current - 1,
      PageUp: current + 10,
      PageDown: current - 10,
      Home: 0,
      End: last,
    };
    const target = moves[event.key];
    if (target === undefined) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, target)));
  };

  const { mostReplayed } = map;
  return (
    <figure className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {description} {t("summary", { listeners: map.listeners })}
      </p>
      <div className={cn("flex flex-col gap-1", inset && "ps-15")}>
        <div
          role="slider"
          tabIndex={0}
          aria-label={t("label", { track: trackTitle })}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={active ?? 0}
          aria-valuetext={active === null ? t("hint") : readout(active)}
          onPointerDown={(event) => setActive(indexAt(event))}
          onPointerMove={(event) => setActive(indexAt(event))}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") setActive(null);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => setActive((current) => current ?? 0)}
          onBlur={() => setActive(null)}
          className="flex h-16 cursor-crosshair touch-pan-y rounded-sm sm:gap-px focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {map.bins.map((bin, index) => (
            <div key={bin.startMs} className="flex min-w-0 flex-1 flex-col gap-0.5">
              {/* The replay row: a mark over each part someone heard again. */}
              <div className={cn("h-1.5", bin.replayers > 0 ? "bg-signal" : "bg-transparent")} />
              <div className="flex flex-1 items-end">
                <div
                  className={cn(
                    "w-full",
                    HEAT_CLASSES[heatLevel(bin, map.listeners)],
                    active === index && "outline-2 outline-offset-1 outline-foreground",
                  )}
                  style={{ height: `${Math.round((heights?.[index] ?? FLAT_BAR) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
        <div className="flex justify-between font-pixel text-xs text-muted-foreground tabular-nums">
          <span>{formatPlayTime(0)}</span>
          <span>{formatPlayTime(map.durationMs)}</span>
        </div>
        <p aria-hidden className="min-h-5 text-sm">
          {active === null ? (
            <span className="text-muted-foreground">{t("hint")}</span>
          ) : (
            readout(active)
          )}
        </p>
      </div>
      <figcaption className="flex flex-col gap-2 text-sm">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-muted-foreground">
          <li className="flex items-center gap-2">
            <span aria-hidden className="size-3 bg-heat-0" />
            {t("legendNobody")}
          </li>
          <li className="flex items-center gap-2">
            {t("legendFewer")}
            <span aria-hidden className="flex gap-px">
              {HEAT_CLASSES.slice(1).map((heat) => (
                <span key={heat} className={cn("size-3", heat)} />
              ))}
            </span>
            {t("legendMore")}
          </li>
          <li className="flex items-center gap-2">
            <span aria-hidden className="h-1.5 w-3 bg-signal" />
            {t("legendReplayed")}
          </li>
        </ul>
        <p>
          {mostReplayed
            ? t("mostReplayed", {
                from: formatPlayTime(mostReplayed.startMs),
                to: formatPlayTime(mostReplayed.endMs),
                count: mostReplayed.replayers,
              })
            : t("noReplays")}
        </p>
        {map.leftOut > 0 ? (
          <p className="text-muted-foreground">{t("leftOut", { count: map.leftOut })}</p>
        ) : null}
      </figcaption>
    </figure>
  );
}
