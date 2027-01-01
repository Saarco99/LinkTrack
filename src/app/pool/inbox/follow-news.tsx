"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useInboxCount } from "@/components/pool/inbox-badge";
import { useRefresh } from "@/components/use-refresh";
import type { InboxCount } from "@/server/services/pool-news";

/**
 * Before the list of notifications: shows new ones by themselves, and a screen
 * reader says once how many came. Under somebody who reads further down
 * nothing moves. The new ones are there when they are back at the top, and
 * only then they count as read.
 */
export function FollowNews({ page }: { page: InboxCount }) {
  const t = useTranslations("pool.inbox");
  const refresh = useRefresh();
  const newest = useInboxCount(page);
  const top = useRef<HTMLDivElement>(null);
  const [isAtTop, setIsAtTop] = useState(false);
  const [seen, setSeen] = useState({ count: page.notifications, came: 0, at: 0 });
  const { notifications: count, at } = newest;
  if (count !== seen.count) {
    // Fewer is what somebody has read.
    setSeen(count > seen.count ? { count, came: count - seen.count, at } : { ...seen, count });
  }

  useEffect(() => {
    if (!top.current) return;
    const observer = new IntersectionObserver(([entry]) => setIsAtTop(!!entry?.isIntersecting));
    observer.observe(top.current);
    return () => observer.disconnect();
  }, []);

  const isMissing = seen.at > page.at;
  // With every answer: without a connection the next one tries again.
  useEffect(() => {
    if (isMissing && isAtTop) void refresh();
  }, [isMissing, isAtTop, newest, refresh]);

  return (
    <div ref={top} role="status" className="sr-only">
      {seen.came > 0 ? <span key={seen.at}>{t("came", { count: seen.came })}</span> : null}
    </div>
  );
}
