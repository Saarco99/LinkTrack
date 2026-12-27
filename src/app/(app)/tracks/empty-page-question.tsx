"use client";

import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";

/**
 * Gives the focus to the button that asked, once "Keep it" has gone away with
 * the question. Only then: effects also run when a page is shown again.
 */
export function useFocusBack(button: RefObject<HTMLElement | null>): () => void {
  const due = useRef(false);
  useEffect(() => {
    if (!due.current) return;
    due.current = false;
    button.current?.focus();
  });
  return () => {
    due.current = true;
  };
}

/**
 * Asked before a change that would give people a page with nothing to play.
 * It takes the focus once, so nobody misses it; the caller gives it back.
 * Give it the number of people as its key: another number is a new question.
 */
export function EmptyPageQuestion({
  question,
  children,
  buttons,
}: {
  question: string;
  /** What happens to the messages, and what to do instead. */
  children: ReactNode;
  buttons: ReactNode;
}) {
  const id = useId();
  const title = useRef<HTMLParagraphElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current) return;
    shown.current = true;
    title.current?.focus({ preventScroll: true });
    // The whole question with its two buttons, not only its first line.
    title.current?.parentElement?.scrollIntoView({ block: "center" });
  }, []);
  return (
    <div
      role="group"
      aria-labelledby={`${id}-question`}
      aria-describedby={`${id}-what`}
      className="flex basis-full flex-col gap-3 pixel-box border border-signal bg-card p-4"
    >
      <p
        id={`${id}-question`}
        ref={title}
        tabIndex={-1}
        aria-describedby={`${id}-what`}
        className="font-medium wrap-anywhere outline-none"
      >
        {question}
      </p>
      <div id={`${id}-what`} className="flex flex-col gap-2 text-sm">
        {children}
      </div>
      <div className="flex flex-wrap gap-2">{buttons}</div>
    </div>
  );
}
