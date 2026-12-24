"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

// Kept outside the component: a refresh that mounts it again must not ask again.
let askedFor: string | null = null;

/**
 * The menu stays while pages change, so it can still offer a page this account
 * may no longer open. The "not found" page asks the server for it again, once.
 */
export function FreshMenu() {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (askedFor === pathname) return;
    askedFor = pathname;
    router.refresh();
  }, [router, pathname]);
  return null;
}
