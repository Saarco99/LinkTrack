"use client";

import { useEffect, useRef, useState } from "react";
import { PixelIcon } from "@/components/pixel/icons";

/**
 * A row that opens and closes what is under it. It is a plain `<details>`, so
 * the keyboard and screen readers work, and it works before the page's scripts.
 */
export function Disclosure({
  heading,
  note,
  defaultOpen = false,
  children,
}: {
  /** The heading element, so each page keeps its own heading order. */
  heading: React.ReactNode;
  /** A few words on what is inside, readable while it is closed. */
  note?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  // Kept for the life of the page: a refresh after saving must not close what
  // the artist is working in, also when `defaultOpen` is false by then.
  const [open] = useState(defaultOpen);
  const ref = useRef<HTMLDetailsElement>(null);
  // Next.js keeps a visited page and shows it again, so a later visit can ask
  // for an open row that was closed on the first one.
  const askedOpen = useRef(defaultOpen);
  useEffect(() => {
    if (defaultOpen && !askedOpen.current && ref.current) ref.current.open = true;
    askedOpen.current = defaultOpen;
  }, [defaultOpen]);
  // A link to a field in here, such as "Change the address", has to show it.
  // Not every browser opens a closed `<details>` for that.
  useEffect(() => {
    const reveal = () => {
      const target = document.getElementById(decodedHash());
      if (!target || !ref.current?.contains(target)) return;
      ref.current.open = true;
      target.scrollIntoView({ block: "center" });
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, []);
  return (
    <details ref={ref} open={open} className="group pixel-box border bg-card">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <PixelIcon name="down" className="size-3 shrink-0 group-open:rotate-180" />
        {heading}
        {note ? <span className="text-sm text-muted-foreground">{note}</span> : null}
      </summary>
      <div className="border-t border-border p-4">{children}</div>
    </details>
  );
}

function decodedHash(): string {
  try {
    return decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return "";
  }
}
