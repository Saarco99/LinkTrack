import { cn } from "@/lib/utils";
import {
  KICK_LINE,
  KICK_LINE_WIDTH,
  MARK_GLOW,
  MARK_GLOW_CENTER,
  MARK_INK,
  MARK_VIEWBOX,
} from "@/lib/brand-mark";

// Every copy of the mark defines the same gradient, so one shared id is safe.
const GLOW_ID = "linktrack-mark-glow";

/** The mark: a kick drum's waveform on a glowing orange tile. Same drawing as src/app/icon.svg. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox={MARK_VIEWBOX} aria-hidden className={cn("size-8 shrink-0", className)}>
      <defs>
        <radialGradient id={GLOW_ID} {...MARK_GLOW_CENTER}>
          {MARK_GLOW.map((stop) => (
            <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
          ))}
        </radialGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill={`url(#${GLOW_ID})`} />
      <path
        d={KICK_LINE}
        fill="none"
        stroke={MARK_INK}
        strokeWidth={KICK_LINE_WIDTH}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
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
