"use client";

import { useTranslations } from "next-intl";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { HoldButton } from "@/components/hold-button";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const Done = createContext<(message: string) => void>(() => {});

/**
 * A list of what somebody can take back. Its buttons go with what they delete,
 * so the heading takes the keyboard focus and the line under it says what
 * happened.
 */
export function OwnList({
  id,
  title,
  isInner = false,
  children,
}: {
  id: string;
  title: string;
  /** Inside a part of the page that has its own heading. */
  isInner?: boolean;
  children: ReactNode;
}) {
  const Heading = isInner ? "h3" : "h2";
  const heading = useRef<HTMLHeadingElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const done = useCallback((what: string) => {
    setMessage(what);
    heading.current?.focus();
  }, []);
  // Next.js keeps the page when they go on. Back on it, this is old news.
  useEffect(() => () => setMessage(null), []);
  return (
    <section aria-labelledby={id} className="flex max-w-xl flex-col gap-4">
      <Heading
        id={id}
        ref={heading}
        tabIndex={-1}
        className={cn("font-pixel outline-none", isInner ? "text-base" : "text-2xl")}
      >
        {title}
      </Heading>
      <p role="status" className="text-sm wrap-anywhere text-success empty:-mt-4">
        {message}
      </p>
      <Done value={done}>{children}</Done>
    </section>
  );
}

/** With a `question` the button has to be held: this cannot be given again. */
export function TakeBack({
  action,
  label,
  done,
  question,
  variant = "outline",
  size,
  children,
}: {
  /** False when it was not done after all. */
  action: () => Promise<void | boolean>;
  /** Names the track for a screen reader; the button's own words are in it. */
  label?: string;
  /** What the list says afterwards. */
  done: string;
  question?: string;
  variant?: "outline" | "ghost";
  size?: "sm";
  children: ReactNode;
}) {
  const t = useTranslations("pool.takeBack");
  const say = use(Done);
  const [message, setMessage] = useState<"hint" | "failed" | null>(null);
  const [pending, startTransition] = useTransition();
  const run = () =>
    startTransition(async () => {
      try {
        if ((await action()) === false) return setMessage("failed");
        setMessage(null);
        say(done);
      } catch {
        setMessage("failed");
      }
    });
  // The button was off while it worked, which takes the keyboard focus from it.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message === "failed" && !pending) box.current?.querySelector("button")?.focus();
  }, [message, pending]);
  const button = { variant, size, pending, "aria-label": label };
  return (
    <div ref={box} className="flex flex-col items-start">
      {question ? (
        <HoldButton
          {...button}
          hint={t("hint")}
          question={question}
          onShortPress={() => setMessage("hint")}
          onHold={run}
        >
          {children}
        </HoldButton>
      ) : (
        <Button {...button} type="button" onClick={run}>
          {children}
        </Button>
      )}
      <p role="status" className="text-sm not-empty:mt-2">
        {message ? t(message) : null}
      </p>
    </div>
  );
}
