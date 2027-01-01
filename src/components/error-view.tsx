"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { serverAnswers } from "@/lib/reach-server";

export interface ErrorTexts {
  title: string;
  body: string;
  again: string;
  noAnswer: string;
}

/** The words of an error page and "Try again". Needs nothing around it: `global-error.tsx` has no layout. */
export function ErrorView({
  retry,
  texts,
  children,
}: {
  retry: () => void;
  texts: ErrorTexts;
  /** Other ways on, next to "Try again". None on a recipient's page. */
  children?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const [noAnswer, setNoAnswer] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // What had the focus is gone with the page.
  useEffect(() => heading.current?.focus(), []);
  const again = async () => {
    setAsking(true);
    setNoAnswer(false);
    // Without a connection, Next.js would leave for the browser's own error page.
    const answers = await serverAnswers();
    setAsking(false);
    setNoAnswer(!answers);
    if (answers) retry();
  };
  return (
    <div className="flex max-w-prose flex-col items-start gap-6">
      <h1 ref={heading} tabIndex={-1} className="font-pixel text-4xl text-balance outline-none">
        {texts.title}
      </h1>
      <p className="text-muted-foreground">{texts.body}</p>
      <div className="flex flex-wrap gap-3">
        <Button type="button" pending={asking} onClick={() => void again()}>
          {texts.again}
        </Button>
        {children}
      </div>
      <p role="status" className="text-sm text-signal empty:hidden">
        {noAnswer ? texts.noAnswer : null}
      </p>
    </div>
  );
}
