"use client";

import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";
import type { InboxCount } from "@/server/services/pool-news";

/*
 * How much is new in the inbox. The server says it with the page; reading a
 * chat or the notifications says it again, without a new page.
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

/** For a link to the inbox: new messages and notifications together. With `part`, one of them alone. */
export function InboxBadge({
  count,
  part,
}: {
  count: InboxCount;
  part?: "messages" | "notifications";
}) {
  const { messages, notifications } = useInboxCount(count);
  if (part) return <NewCount value={part === "messages" ? messages : notifications} />;
  return <NewCount value={messages + notifications} />;
}
