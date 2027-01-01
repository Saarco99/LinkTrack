"use client";

import { usePathname } from "next/navigation";

const HELP = "/help";
const isUnder = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

export function useIsActive() {
  const pathname = usePathname();
  return (href: string) => isUnder(pathname, href);
}

/**
 * Help remembers the page it was opened from (the path only), so "Report a
 * problem" can fill it in.
 */
export function useHelpHref() {
  const pathname = usePathname();
  if (isUnder(pathname, HELP)) return HELP;
  return `${HELP}?${new URLSearchParams({ from: pathname }).toString()}`;
}
