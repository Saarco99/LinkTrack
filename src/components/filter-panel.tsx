"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";

const FOCUSABLE = 'select, input:not([type="hidden"]), textarea, button, a[href]';

/**
 * Filters that fold behind one button on phones, where a form above a list
 * pushes the list off the first screen. From the `sm` breakpoint up the
 * filters always show and the button is gone. Opening moves focus to the
 * first control; Escape or the button closes the panel and focus goes back
 * to the button.
 */
export function FilterPanel({
  toggle,
  activeCount,
  activeLabel,
  children,
}: {
  /** The button's word, such as "Filter". */
  toggle: string;
  /** Filters in use, shown on the button as "Filter · 2". */
  activeCount: number;
  /** What a screen reader says instead, such as "Filter, 2 on", so it does not read "Filter dot 2". */
  activeLabel: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    else if (wasOpen.current) buttonRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    setOpen(false);
  };

  return (
    <div className="flex flex-col gap-3">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={cn(buttonVariants({ variant: "outline" }), "self-start sm:hidden")}
      >
        {activeCount > 0 ? (
          <>
            <span aria-hidden="true">
              {toggle} · {activeCount}
            </span>
            <span className="sr-only">{activeLabel}</span>
          </>
        ) : (
          toggle
        )}
      </button>
      <div
        id={panelId}
        ref={panelRef}
        onKeyDown={closeOnEscape}
        className={cn(open ? "block" : "hidden", "sm:block")}
      >
        {children}
      </div>
    </div>
  );
}
