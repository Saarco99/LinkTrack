"use client";

import { useCallback, useRef, useState } from "react";

const BOXES = 'input[type="checkbox"][name="contactId"]';

/**
 * Counts the ticked `contactId` boxes inside a form the server rendered.
 * `total` is how many people the page shows. The contacts screen renders each
 * person twice (phone cards and a desktop table, one hidden), so people are
 * counted by id, not by box. Key the form by the people it shows, so a new
 * page starts with nobody ticked.
 */
export function useSelection(total: number) {
  const ref = useRef<HTMLFormElement>(null);
  const [picked, setPicked] = useState(0);

  const boxes = useCallback(
    () => Array.from(ref.current?.querySelectorAll<HTMLInputElement>(BOXES) ?? []),
    [],
  );
  const recount = useCallback(() => {
    setPicked(
      new Set(
        boxes()
          .filter((box) => box.checked)
          .map((box) => box.value),
      ).size,
    );
  }, [boxes]);
  /** Ticks or unticks every box on the page, without touching the count. */
  const tickAll = useCallback(
    (checked: boolean) => {
      for (const box of boxes()) box.checked = checked;
    },
    [boxes],
  );
  const setAll = useCallback(
    (checked: boolean) => {
      tickAll(checked);
      recount();
    },
    [tickAll, recount],
  );

  return {
    ref,
    picked,
    allPicked: total > 0 && picked === total,
    recount,
    setAll,
    tickAll,
    resetCount: () => setPicked(0),
  };
}

/**
 * The bar with what to do with the ticked people. It stays in reach while the
 * artist ticks people further down, above the phone tab bar and the mini player.
 */
export const SELECTION_BAR_CLASS =
  "sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom)+var(--mini-player-space,0px))] z-10 -mx-1 border-t border-border bg-background/95 px-1 py-3 backdrop-blur md:bottom-[var(--mini-player-space,0px)]";
