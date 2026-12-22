"use client";

import { useId, useState } from "react";
import { cn } from "@/lib/utils";
import {
  KICK_LINE,
  KICK_LINE_WIDTH,
  MARK_GLOW,
  MARK_GLOW_CENTER,
  MARK_INK,
  MARK_VIEWBOX,
} from "@/lib/brand-mark";

/**
 * The mark: a kick drum's waveform on a glowing orange tile. Same drawing as
 * src/app/icon.svg. Pressing it sends the waveform through the tile once, a
 * small answer to the press; it stays still for people who ask for less motion.
 */
export function LogoMark({ className }: { className?: string }) {
  const [playing, setPlaying] = useState(false);
  // Each copy needs its own gradient id: url(#id) resolves to the first match
  // in the page, and a copy inside a hidden sidebar (display: none) paints
  // nothing, which left the phone header's tile invisible.
  const id = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const glowId = `linktrack-mark-glow-${id}`;
  const clipId = `linktrack-mark-clip-${id}`;
  return (
    <svg
      viewBox={MARK_VIEWBOX}
      aria-hidden
      className={cn("size-8 shrink-0", className)}
      onPointerDown={() => setPlaying(true)}
    >
      <defs>
        <radialGradient id={glowId} {...MARK_GLOW_CENTER}>
          {MARK_GLOW.map((stop) => (
            <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
          ))}
        </radialGradient>
        <clipPath id={clipId}>
          <rect width="64" height="64" rx="14" />
        </clipPath>
      </defs>
      <rect width="64" height="64" rx="14" fill={`url(#${glowId})`} />
      <g clipPath={`url(#${clipId})`}>
        <path
          className={cn(playing && "animate-wave-through")}
          onAnimationEnd={() => setPlaying(false)}
          d={KICK_LINE}
          fill="none"
          stroke={MARK_INK}
          strokeWidth={KICK_LINE_WIDTH}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="font-pixel text-xl">
        Link<span className="text-primary">Track</span>
      </span>
    </span>
  );
}
