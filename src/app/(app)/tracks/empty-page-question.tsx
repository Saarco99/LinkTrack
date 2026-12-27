"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/**
 * Asked before a change that would give people a page with nothing to play.
 * It takes the focus, so nobody misses it; the caller gives it back.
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
  useEffect(() => {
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
        className="font-medium outline-none"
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
