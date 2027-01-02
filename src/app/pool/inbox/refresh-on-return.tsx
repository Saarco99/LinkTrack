"use client";

import { useEffect, useRef } from "react";
import { useRefresh } from "@/components/use-refresh";

/**
 * Next.js keeps this page while somebody reads a chat or is in a private pool,
 * and "Back" in the browser shows it as it was. What they saw meanwhile must
 * not be new there.
 */
export function RefreshOnReturn() {
  const refresh = useRefresh();
  const wasShown = useRef(false);
  useEffect(() => {
    if (wasShown.current) void refresh();
    wasShown.current = true;
  }, [refresh]);
  return null;
}
