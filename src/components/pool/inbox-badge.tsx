"use client";

import { useTranslations } from "next-intl";
import { useEffect, useSyncExternalStore } from "react";
import type { InboxCount } from "@/server/services/pool-news";
import { useIsLookedAt } from "./use-is-looked-at";

/*
 * How much is new in the inbox. The server says it with the page; reading a
 * chat or the notifications says it again, without a new page. A layout stays
 * while somebody moves around, so the number also asks by itself.
 */
let newest: InboxCount | null = null;
const watching = new Set<() => void>();
const watch = (changed: () => void) => {
  watching.add(changed);
  return () => watching.delete(changed);
};

/** Shows this number at every way into the inbox. */
export function setInboxCount(answer: InboxCount): void {
  if (newest && newest.at > answer.at) return;
  newest = answer;
  for (const changed of watching) changed();
}

export function useInboxCount(fromServer: InboxCount): InboxCount {
  const kept = useSyncExternalStore(
    watch,
    () => newest,
    () => null,
  );
  return kept && kept.at > fromServer.at ? kept : fromServer;
}

const ASK_EVERY_MS = 60_000;
/** Several numbers on one page ask once. */
let askedAt = 0;

function useFreshCount(): void {
  const lookedAt = useIsLookedAt();
  useEffect(() => {
    if (!lookedAt) return;
    const ask = async () => {
      if (Date.now() - askedAt < ASK_EVERY_MS / 2) return;
      askedAt = Date.now();
      try {
        const answer = await fetch("/pool/inbox/count", { cache: "no-store" });
        // It comes from this site alone.
        if (answer.ok) setInboxCount((await answer.json()) as InboxCount);
      } catch {
        // The next question comes in a minute.
      }
    };
    void ask();
    const timer = setInterval(ask, ASK_EVERY_MS);
    return () => clearInterval(timer);
  }, [lookedAt]);
}

const MOST_SHOWN = 99;

/** A number of new things; nothing when there are none. */
export function NewCount({ value }: { value: number }) {
  const t = useTranslations("pool.inbox");
  if (value === 0) return null;
  return (
    <span className="inline-grid h-5 min-w-5 place-items-center bg-signal px-1 font-pixel text-xs text-signal-foreground">
      <span aria-hidden>{value > MOST_SHOWN ? `${MOST_SHOWN}+` : value}</span>
      <span className="sr-only">{t("new", { count: value })}</span>
    </span>
  );
}

/** Older than every answer. */
const NOT_ASKED: InboxCount = { messages: 0, notifications: 0, at: 0 };

/**
 * For a link to the inbox: new messages and notifications together. With
 * `part`, one of them alone. Without a `count`, as in the artist's app, the
 * number comes a moment after the page, so no page there waits for it.
 */
export function InboxBadge({
  count = NOT_ASKED,
  part,
}: {
  count?: InboxCount;
  part?: "messages" | "notifications";
}) {
  const { messages, notifications } = useInboxCount(count);
  useFreshCount();
  // What one part of the page has just heard, every other part shows too.
  useEffect(() => setInboxCount(count), [count]);
  if (part) return <NewCount value={part === "messages" ? messages : notifications} />;
  return <NewCount value={messages + notifications} />;
}
