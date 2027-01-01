"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { createLiveQuestion, useAsking, useLiveAnswer } from "@/components/live-question";
import type { InboxCount } from "@/server/services/pool-news";

/*
 * How much is new in the inbox. The server says it with the page; reading a
 * chat or the notifications says it again, without a new page. A layout stays
 * while somebody moves around, so the number also asks by itself.
 */
const question = createLiveQuestion<InboxCount>("/pool/inbox/count");

/** Shows this number at every way into the inbox. */
export const setInboxCount = question.hear;

export const useInboxCount = (fromServer: InboxCount): InboxCount =>
  useLiveAnswer(question, fromServer);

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
  useAsking(question);
  // What one part of the page has just heard, every other part shows too.
  useEffect(() => setInboxCount(count), [count]);
  if (part) return <NewCount value={part === "messages" ? messages : notifications} />;
  return <NewCount value={messages + notifications} />;
}
