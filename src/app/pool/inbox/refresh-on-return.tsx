"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Next.js keeps this page while somebody reads a chat, and "Back" in the
 * browser shows it as it was. What was read meanwhile must not be new there.
 */
export function RefreshOnReturn() {
  const router = useRouter();
  const wasShown = useRef(false);
  useEffect(() => {
    if (wasShown.current) router.refresh();
    wasShown.current = true;
  }, [router]);
  return null;
}
