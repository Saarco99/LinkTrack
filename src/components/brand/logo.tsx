import { cn } from "@/lib/utils";
import { KICK_BASELINE, KICK_PATH, MARK_VIEWBOX } from "@/lib/brand-mark";

/** The mark: a kick drum's waveform on an orange tile. Same drawing as src/app/icon.svg. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox={MARK_VIEWBOX} aria-hidden className={cn("size-8 shrink-0", className)}>
      <rect width="64" height="64" rx="16" fill="var(--primary)" />
      <g fill="var(--primary-foreground)">
        <path d={KICK_PATH} />
        <rect {...KICK_BASELINE} rx={KICK_BASELINE.height / 2} />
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
