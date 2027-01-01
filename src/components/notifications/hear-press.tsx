"use client";

import { useEffect } from "react";
import { loadPage } from "@/lib/full-page-load";
import { noticePathOr } from "@/lib/notice-paths";
import { hearPresses, openPathOf } from "@/lib/notification-press";

/**
 * For public pages, such as the terms: the app links to them, and on an iPhone
 * they then fill its one window. They have nothing that could be lost. A page
 * for recipients never gets this.
 */
export function HearPress() {
  useEffect(
    () =>
      hearPresses({
        answer: () => "no",
        open: (path) => loadPage(openPathOf(noticePathOr(path) ?? "/dashboard")),
      }),
    [],
  );
  return null;
}
