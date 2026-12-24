"use client";

import { useEffect, useRef } from "react";
import { startLoading } from "@/lib/loading-clock";
import { cn } from "@/lib/utils";

// Class names, not style attributes: listening pages forbid inline styles (CSP).
const BARS = [
  "[animation-delay:0ms]",
  "[animation-delay:80ms]",
  "[animation-delay:160ms]",
  "[animation-delay:240ms]",
];

/**
 * The purple bars of a page part that is loading. They jump one after another
 * when the string pulled out of the logo arrives, on the same clock.
 */
export function LoadingBars({ className }: { className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    // Bars that came with the page's HTML moved before this code ran.
    const began = ref.current?.firstElementChild?.getAnimations()[0]?.startTime;
    return startLoading(typeof began === "number" ? began : performance.now());
  }, []);
  return (
    <span
      ref={ref}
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
