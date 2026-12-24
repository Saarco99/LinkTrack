"use client";

import { useEffect, useRef } from "react";
import { followBars, stopLoading } from "@/lib/loading-clock";
import { cn } from "@/lib/utils";

// The first is MOVES_AFTER_MS in lib/loading-clock.ts. Class names, not style
// attributes: listening pages forbid inline styles (CSP).
const BARS = [
  "[animation-delay:450ms]",
  "[animation-delay:530ms]",
  "[animation-delay:610ms]",
  "[animation-delay:690ms]",
];

/**
 * The purple bars of a page part that is loading. They jump one after another
 * when the string pulled out of the logo arrives, on the same clock.
 */
export function LoadingBars({ className }: { className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const bars = ref.current;
    if (!bars) return;
    followBars(bars);
    return () => stopLoading(bars);
  }, []);
  return (
    <span
      ref={ref}
      // The logo looks for these on a page that is still arriving (loading-clock.ts).
      data-loading-bars=""
      aria-hidden
      className={cn("inline-flex h-3 items-end gap-px text-signal", className)}
    >
      {BARS.map((delay) => (
        <span
          key={delay}
          className={cn(
            "animate-eq-relay h-full w-[3px] bg-[repeating-linear-gradient(to_top,currentColor_0_2px,transparent_2px_3px)]",
            delay,
          )}
        />
      ))}
    </span>
  );
}
