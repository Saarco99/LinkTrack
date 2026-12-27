import { PixelIcon } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";

/** The big square beside a waveform. */
export function PlayButton({
  label,
  playing,
  compact = false,
  onClick,
}: {
  label: string;
  playing: boolean;
  compact?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "grid shrink-0 place-items-center rounded-md bg-primary text-primary-foreground shadow-[0_var(--button-drop,3px)_0_0_var(--primary-edge)] transition-transform hover:scale-105 active:translate-y-[var(--button-drop,3px)] active:shadow-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        compact ? "size-9 pointer-coarse:size-11" : "size-12",
      )}
    >
      <PixelIcon
        name={playing ? "pause" : "play"}
        className={cn(compact ? "size-4" : "size-5", !playing && "translate-x-px")}
      />
    </button>
  );
}
