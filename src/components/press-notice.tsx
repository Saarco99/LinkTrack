"use client";

import { useEffect, useSyncExternalStore } from "react";
import { reachServer, type Reached } from "@/lib/reach-server";

let shown = false;
const listeners = new Set<() => void>();
const show = (now: boolean) => {
  if (now === shown) return;
  shown = now;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/**
 * `reachServer`, and the area's `PressNotice` says it when no answer came.
 * For a button or a list that calls a Server Action itself; a form uses
 * `useServerAction` or `ActionForm`.
 */
export async function askServer<T>(ask: () => Promise<T> | T): Promise<Reached<T>> {
  show(false);
  const result = await reachServer(ask);
  if (!result.reached) show(true);
  return result;
}

/**
 * One line over the page after a press that got no answer. Once in the layout
 * of an area, so that no form has to bring its own. It takes no press away
 * from what is under it, and goes with the next one.
 */
export function PressNotice({ text }: { text: string }) {
  const visible = useSyncExternalStore(
    subscribe,
    () => shown,
    () => false,
  );
  useEffect(() => {
    if (!visible) return;
    // The press that failed may still be held, and ends with a click of its own.
    let isNew = false;
    const onStart = () => {
      isNew = true;
    };
    const onClick = () => {
      if (isNew) show(false);
    };
    window.addEventListener("pointerdown", onStart, true);
    window.addEventListener("keydown", onStart, true);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("pointerdown", onStart, true);
      window.removeEventListener("keydown", onStart, true);
      window.removeEventListener("click", onClick, true);
    };
  }, [visible]);
  return (
    // aria-live next to the role: an open dialog hides everything else from screen readers.
    <div
      role="alert"
      aria-live="assertive"
      className="pointer-events-none fixed inset-x-4 top-[calc(1rem+env(safe-area-inset-top))] z-60 flex justify-center"
    >
      {visible ? (
        <p className="max-w-md border border-background bg-foreground px-4 py-3 text-sm text-background">
          {text}
        </p>
      ) : null}
    </div>
  );
}
