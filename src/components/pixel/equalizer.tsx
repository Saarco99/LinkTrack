import { cn } from "@/lib/utils";

// Class names, not style attributes: listening pages forbid inline styles (CSP).
const BARS = [
  "[animation-delay:-0.2s]",
  "[animation-delay:-0.6s]",
  "[animation-delay:-0.4s]",
  "[animation-delay:-0.8s]",
];

/** Four bouncing bars made of pixel cells, shown while a track plays. */
export function PixelEqualizer({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("inline-flex h-3 items-end gap-px text-signal", className)}>
      {BARS.map((delay) => (
        <span
          key={delay}
          className={cn(
            "animate-eq h-full w-[3px] bg-[repeating-linear-gradient(to_top,currentColor_0_2px,transparent_2px_3px)]",
            delay,
          )}
        />
      ))}
    </span>
  );
}
