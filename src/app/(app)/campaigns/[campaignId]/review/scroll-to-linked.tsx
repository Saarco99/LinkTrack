"use client";

import { useEffect } from "react";

/**
 * Goes to the part of the page that the address names, for ids that start with
 * `prefix`. The page streams in after the browser and Next.js looked for it.
 */
export function ScrollToLinked({ prefix }: { prefix: string }) {
  useEffect(() => {
    const go = () => {
      const id = window.location.hash.slice(1);
      if (!id.startsWith(prefix)) return;
      const target = document.getElementById(id);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center" });
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, [prefix]);
  return null;
}
