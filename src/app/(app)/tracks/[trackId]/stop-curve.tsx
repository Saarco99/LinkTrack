"use client";

import { useTranslations } from "next-intl";
import { usePart } from "@/components/tracking/use-part";
import { cn } from "@/lib/utils";
import { formatPlayTime } from "@/server/domain/audio";
import type { Curve } from "@/server/domain/pool-curve";

/** The text version has about this many lines. */
const LINES = 12;

/** How many people heard each part, and where the most of them stop. */
export function StopCurve({ curve, label }: { curve: Curve; label: string }) {
  const t = useTranslations("tracks.pool.stops");
  const { active, props } = usePart(curve.parts.length);
  const { listeners, parts, mostStop } = curve;
  const most = Math.max(...parts.map((part) => part.listeners));
  const readout = (index: number) => {
    const part = parts[index];
    if (!part) return "";
    return t("readout", {
      time: formatPlayTime(part.startMs),
      heard: part.listeners,
      listeners,
    });
  };
  const step = Math.ceil(parts.length / LINES);
  return (
    <figure className="flex max-w-xl flex-col gap-2">
      <p>
        {mostStop
          ? t("most", {
              from: formatPlayTime(mostStop.startMs),
              to: formatPlayTime(mostStop.endMs),
              people: mostStop.people,
              listeners,
            })
          : t("none", { listeners })}
      </p>
      <div
        {...props}
        aria-label={label}
        aria-valuetext={active === null ? t("hint") : readout(active)}
        className="flex h-20 cursor-crosshair touch-pan-y items-end border-b focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {parts.map((part, index) => {
          const isStop =
            mostStop !== null && part.startMs >= mostStop.startMs && part.endMs <= mostStop.endMs;
          return (
            <div key={part.startMs} className="relative flex h-full min-w-0 flex-1 items-end">
              {/* Also where few are left, the place shows at its full height. */}
              {isStop ? <div className="absolute inset-0 bg-signal/25" /> : null}
              <div
                className={cn(
                  "relative w-full",
                  isStop ? "bg-signal" : "bg-heat-3",
                  active === index && "bg-foreground",
                )}
                style={{ height: `${Math.round((part.listeners / most) * 100)}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="flex justify-between font-pixel text-xs text-muted-foreground tabular-nums">
        <span>{formatPlayTime(parts[0]?.startMs ?? 0)}</span>
        <span>{formatPlayTime(parts.at(-1)?.endMs ?? 0)}</span>
      </div>
      <p aria-hidden className="min-h-5 text-sm text-muted-foreground">
        {active === null ? t("hint") : readout(active)}
      </p>
      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          {t("asText")}
        </summary>
        <ul className="flex flex-col gap-1 tabular-nums">
          {parts.flatMap((part, index) =>
            index % step === 0 ? [<li key={part.startMs}>{readout(index)}</li>] : [],
          )}
        </ul>
      </details>
    </figure>
  );
}
