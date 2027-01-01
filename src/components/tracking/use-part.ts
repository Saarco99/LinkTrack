import { useState, type KeyboardEvent, type PointerEvent } from "react";

/**
 * The part of a chart that is being read, by pointer, finger or keyboard.
 * Spread `props` on the element with role="slider" that holds `count` parts
 * side by side.
 */
export function usePart(count: number) {
  const [active, setActive] = useState<number | null>(null);
  const last = count - 1;
  const isRtl = (element: Element) => getComputedStyle(element).direction === "rtl";

  const read = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return setActive(0);
    const fraction = (event.clientX - box.left) / box.width;
    // Logical direction: in RTL the track starts at the right.
    const at = Math.min(1, Math.max(0, isRtl(event.currentTarget) ? 1 - fraction : fraction));
    setActive(Math.min(last, Math.floor(at * count)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const rtl = isRtl(event.currentTarget);
    const current = active ?? 0;
    const moves: Record<string, number> = {
      [rtl ? "ArrowLeft" : "ArrowRight"]: current + 1,
      [rtl ? "ArrowRight" : "ArrowLeft"]: current - 1,
      ArrowUp: current + 1,
      ArrowDown: current - 1,
      PageUp: current + 10,
      PageDown: current - 10,
      Home: 0,
      End: last,
    };
    const target = moves[event.key];
    if (target === undefined) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, target)));
  };

  return {
    active,
    props: {
      role: "slider",
      tabIndex: 0,
      "aria-valuemin": 0,
      "aria-valuemax": last,
      "aria-valuenow": active ?? 0,
      onPointerDown: read,
      onPointerMove: read,
      onPointerLeave: (event: PointerEvent<HTMLElement>) => {
        if (event.pointerType === "mouse") setActive(null);
      },
      onKeyDown,
      onFocus: () => setActive((current) => current ?? 0),
      onBlur: () => setActive(null),
    },
  } as const;
}
