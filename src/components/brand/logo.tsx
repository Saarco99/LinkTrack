"use client";

import { useEffect, useId, useRef } from "react";
import { cn } from "@/lib/utils";
import {
  KICK_LINE,
  KICK_LINE_WIDTH,
  MARK_GLOW,
  MARK_GLOW_CENTER,
  MARK_INK,
  MARK_VIEWBOX,
} from "@/lib/brand-mark";
import {
  followBarsOnPage,
  loadingSince,
  nextRoundStart,
  onLoadingStart,
} from "@/lib/loading-clock";
import { STRING_PULL_MS, stringPullFrame } from "@/lib/string-pull";

const wantsLessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Moves the string for one round that began at `start`. */
function run(
  line: SVGPathElement,
  frame: { current: number | null },
  start: number,
  after?: () => void,
) {
  const step = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - start) / STRING_PULL_MS));
    line.setAttribute("d", t < 1 ? stringPullFrame(KICK_LINE, t) : KICK_LINE);
    frame.current = t < 1 ? requestAnimationFrame(step) : null;
    if (t === 1) after?.();
  };
  frame.current = requestAnimationFrame(step);
}

/**
 * The mark: a kick drum's waveform on a glowing tile, orange or in the main
 * colour of the app's theme. Same drawing as src/app/icon.svg. Pressing it
 * pulls the waveform out like a string and lets it fold back in
 * (lib/string-pull.ts). It does the same by itself while a page part loads,
 * together with the purple bars (lib/loading-clock.ts). It stays still for
 * people who ask for less motion.
 */
export function LogoMark({ className }: { className?: string }) {
  const lineRef = useRef<SVGPathElement>(null);
  const frameRef = useRef<number | null>(null);
  const followRef = useRef<() => void>(undefined);
  useEffect(() => {
    const follow = () => {
      const since = loadingSince();
      const line = lineRef.current;
      if (since === null || frameRef.current !== null || !line) return;
      if (wantsLessMotion()) return;
      const start = nextRoundStart(since, performance.now(), STRING_PULL_MS);
      const wait = (now: number) => {
        if (loadingSince() !== since) {
          // There at once, so nothing moves, or another part's bars go on.
          frameRef.current = null;
          follow();
        } else if (now < start) frameRef.current = requestAnimationFrame(wait);
        else run(line, frameRef, start, follow);
      };
      frameRef.current = requestAnimationFrame(wait);
    };
    const stopListening = onLoadingStart(follow);
    followRef.current = follow;
    followBarsOnPage();
    follow();
    return () => {
      stopListening();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, []);

  function pull() {
    const line = lineRef.current;
    if (!line || frameRef.current !== null || wantsLessMotion()) return;
    // The press may open a page that loads longer than this one round.
    run(line, frameRef, performance.now(), () => followRef.current?.());
  }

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
      onPointerDown={pull}
    >
      <defs>
        <radialGradient id={glowId} {...MARK_GLOW_CENTER}>
          {MARK_GLOW.map((stop) => (
            <stop
              key={stop.part}
              offset={stop.offset}
              // The app's theme sets these (domain/app-theme.ts); without one it is the brand's.
              // Attributes and no style: pages with a strict CSP refuse a style of an element.
              stopColor={`var(--logo-${stop.part}, ${stop.color})`}
            />
          ))}
        </radialGradient>
        <clipPath id={clipId}>
          <rect width="64" height="64" rx="14" />
        </clipPath>
      </defs>
      <rect width="64" height="64" rx="14" fill={`url(#${glowId})`} />
      <g clipPath={`url(#${clipId})`}>
        <path
          ref={lineRef}
          d={KICK_LINE}
          fill="none"
          stroke={`var(--logo-ink, ${MARK_INK})`}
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
      {/* The name keeps the pixel font, even where the app's theme turned it off. */}
      <span className="font-(family-name:--font-geist-pixel-square) text-xl">
        Link<span className="text-primary">Track</span>
      </span>
    </span>
  );
}
