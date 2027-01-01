import { cn } from "@/lib/utils";

/**
 * One answer to a question on a listening page. A press sends it, so the form
 * around it needs nothing else and works with the keyboard.
 */
export function AnswerButton({
  name,
  value,
  label,
  ariaLabel,
  chosen,
  good = false,
  compact = false,
  disabled,
  describedBy,
}: {
  name: string;
  value: string;
  label: string;
  /** For a label that says too little alone, such as a number. */
  ariaLabel?: string;
  chosen: boolean;
  /** The answer the artist hopes for shows in green when it is chosen. */
  good?: boolean;
  compact?: boolean;
  disabled: boolean;
  /** Id of a text that says what a press does. */
  describedBy?: string;
}) {
  return (
    <button
      type="submit"
      name={name}
      value={value}
      aria-label={ariaLabel}
      aria-pressed={chosen}
      aria-describedby={describedBy}
      disabled={disabled}
      className={cn(
        "pixel-box min-h-11 max-w-full border py-2 font-pixel text-sm wrap-anywhere transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60",
        compact ? "px-3" : "px-4",
        chosen
          ? good
            ? "border-success bg-success/15 text-success"
            : "border-primary-ink bg-primary/15 text-primary-ink"
          : "bg-card hover:bg-muted",
      )}
    >
      {label}
    </button>
  );
}
