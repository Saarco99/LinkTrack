import type { ReactNode } from "react";

/**
 * The bar with a step's main button, fixed to the bottom of the screen so the
 * button is in the same place on every step. On phones it sits above the tab
 * bar, and everywhere above the small player when one is open.
 */
export function StepBar({
  children,
  note,
  message,
}: {
  /** The main button first, then quieter choices. */
  children?: ReactNode;
  /** One short line above the buttons. */
  note?: ReactNode;
  /** What went wrong or was saved, shown where the artist just pressed. */
  message?: ReactNode;
}) {
  return (
    <>
      {/* Keeps the end of the page clear of the bar. */}
      <div aria-hidden className="h-24 shrink-0" />
      <div
        data-step-bar
        className="fixed start-0 end-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom)+var(--mini-player-space,0px))] z-10 border-t border-border bg-background md:start-60 md:bottom-[var(--mini-player-space,0px)]"
      >
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 px-5 pt-2.5 pb-3.5 md:px-10">
          {message}
          {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
          {children ? <div className="flex flex-wrap items-center gap-3">{children}</div> : null}
        </div>
      </div>
    </>
  );
}

/** The main button of every step: wide enough for a thumb on a phone. */
export const stepButtonClass = "max-sm:flex-1 max-sm:px-3";
