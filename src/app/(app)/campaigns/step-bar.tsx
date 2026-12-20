import type { ReactNode } from "react";

/**
 * The bar with a step's main button. It stays at the bottom of the screen, so
 * the button is in the same place on every step; on phones it sits above the
 * tab bar. The step around it must fill the page (`flex flex-1 flex-col`).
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
    <div
      data-step-bar
      className="sticky bottom-[calc(3.625rem+env(safe-area-inset-bottom)+var(--mini-player-space,0px))] z-10 -mx-5 mt-auto -mb-[3.375rem] flex flex-col gap-2 border-t border-border bg-background/95 px-5 pt-2.5 pb-3.5 backdrop-blur md:bottom-[var(--mini-player-space,0px)] md:-mx-10 md:-mb-10 md:px-10"
    >
      {message}
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
      {children ? <div className="flex flex-wrap items-center gap-3">{children}</div> : null}
    </div>
  );
}

/** The main button of every step: wide enough for a thumb on a phone. */
export const stepButtonClass = "max-sm:flex-1 max-sm:px-3";
