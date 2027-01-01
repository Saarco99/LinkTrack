"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { useRefresh } from "@/components/use-refresh";

// Kept outside the component: a refresh that mounts it again must not ask again.
let askedFor: string | null = null;

/**
 * The menu stays while pages change, so it can still offer a page this account
 * may no longer open. The "not found" page asks the server for it again, once.
 */
export function FreshMenu() {
  const refresh = useRefresh();
  const pathname = usePathname();
  useEffect(() => {
    if (askedFor === pathname) return;
    askedFor = pathname;
    void refresh();
  }, [refresh, pathname]);
  return null;
}
