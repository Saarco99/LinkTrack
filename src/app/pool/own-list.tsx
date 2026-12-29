"use client";

import { useTranslations } from "next-intl";
import {
  createContext,
  use,
  useCallback,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { HoldButton } from "@/components/hold-button";
import { Button } from "@/components/ui/button";

const Done = createContext<(message: string) => void>(() => {});

/**
 * A list of what somebody can take back. Its buttons go with what they delete,
 * so the heading takes the keyboard focus and the line under it says what
 * happened.
 */
export function OwnList({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const done = useCallback((what: string) => {
    setMessage(what);
    heading.current?.focus();
  }, []);
  return (
    <section aria-labelledby={id} className="flex max-w-xl flex-col gap-4">
      <h2 id={id} ref={heading} tabIndex={-1} className="font-pixel text-2xl outline-none">
        {title}
      </h2>
      <p role="status" className="text-sm wrap-anywhere text-success empty:hidden">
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
  action: () => Promise<void>;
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
        await action();
        setMessage(null);
        say(done);
      } catch {
        setMessage("failed");
      }
    });
  const button = { variant, size, pending, "aria-label": label };
  return (
    <>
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
      <p role="status" className="text-sm empty:hidden">
        {message ? t(message) : null}
      </p>
    </>
  );
}
