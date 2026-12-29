"use client";

import { useLayoutEffect, useRef } from "react";
import { vibrate, wantsLessMotion } from "@/lib/touch-feedback";
import { cn } from "@/lib/utils";
import { rowAt, typeDigit } from "@/lib/wheel";

/** Five rows show at a time. Measured, because larger text in the browser makes them higher. */
const rowHeight = (list: HTMLElement) => list.clientHeight / 5;
/** The next digit still belongs to the number being typed. */
const TYPING_MS = 1200;

export interface WheelColumn {
  id: string;
  /** What the column picks, such as "Hours". */
  label: string;
  values: readonly number[];
  value: number;
  /**
   * May come several times before the next render, also from two columns that
   * turn together, so change the newest value: `set((now) => …)`.
   */
  onChange: (value: number) => void;
  /** The number on the row; the number itself when left out. */
  format?: (value: number) => string;
  /** The short word beside the middle row, such as "min". */
  unit: string;
  /** The value in words for a screen reader, such as "15 seconds". */
  spoken: (value: number) => string;
}

/**
 * Columns that turn like the alarm clock on a phone. Under each one is a real
 * slider that nobody sees: it takes the keyboard and the screen reader, and
 * the rows are only its picture.
 */
export function WheelPicker({
  label,
  columns,
  className,
}: {
  label: string;
  columns: readonly WheelColumn[];
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("relative isolate flex justify-center gap-1 sm:gap-3", className)}
    >
      <div
        aria-hidden
        className="absolute inset-x-0 top-1/2 -z-10 h-11 -translate-y-1/2 border-y-2 border-primary bg-primary/10"
      />
      {columns.map((column) => (
        <Column key={column.id} {...column} />
      ))}
    </div>
  );
}

function Column({ label, values, value, onChange, format = String, unit, spoken }: WheelColumn) {
  const rows = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  /** The row a turn by keyboard or press is on its way to; the rows it passes are not picked. */
  const aim = useRef<number | null>(null);
  /** The row the wheel shows or is on its way to. A fast turn runs ahead of the picked value. */
  const turned = useRef<number | null>(null);
  const typing = useRef({ typed: "", at: 0 });
  const index = Math.max(0, values.indexOf(value));

  useLayoutEffect(() => {
    const list = rows.current;
    if (!list || turned.current === index) return;
    const smooth = turned.current !== null && !wantsLessMotion();
    turned.current = index;
    if (rowAt(list.scrollTop, rowHeight(list), values.length) === index) return;
    aim.current = index;
    list.scrollTo({ top: index * rowHeight(list), behavior: smooth ? "smooth" : "instant" });
  }, [index, values.length]);

  const pick = (row: number) => {
    const next = values[Math.min(values.length - 1, Math.max(0, row))];
    if (next !== undefined) onChange(next);
  };
  const takeOver = () => {
    aim.current = null;
  };

  return (
    <div className="flex items-center gap-1.5 rounded px-1 has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
      <input
        ref={slider}
        type="range"
        className="sr-only"
        aria-label={label}
        aria-valuetext={spoken(value)}
        min={0}
        max={values.length - 1}
        value={index}
        onChange={(event) => pick(Number(event.target.value))}
        onKeyDown={(event) => {
          if (!/^\d$/.test(event.key) || event.metaKey || event.ctrlKey || event.altKey) return;
          event.preventDefault();
          const before =
            event.timeStamp - typing.current.at < TYPING_MS ? typing.current.typed : "";
          const next = typeDigit(before, event.key, values);
          typing.current = { typed: next.typed, at: event.timeStamp };
          if (next.value !== null) pick(values.indexOf(next.value));
        }}
      />
      <div
        ref={rows}
        aria-hidden
        tabIndex={-1}
        onPointerDown={takeOver}
        onTouchStart={takeOver}
        onWheel={takeOver}
        onScroll={(event) => {
          const list = event.currentTarget;
          const row = rowAt(list.scrollTop, rowHeight(list), values.length);
          if (aim.current !== null) {
            if (row === aim.current) aim.current = null;
            return;
          }
          if (row === turned.current) return;
          turned.current = row;
          vibrate(4);
          pick(row);
        }}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          // The middle row is the picked one; a press above or below turns to that row.
          const away = Math.round(
            (event.clientY - box.top - box.height / 2) / rowHeight(event.currentTarget),
          );
          pick(index + away);
          slider.current?.focus({ preventScroll: true });
        }}
        className="h-55 min-w-12 cursor-pointer touch-pan-y [scrollbar-width:none] snap-y snap-mandatory overflow-y-auto overscroll-contain mask-y-from-55% mask-y-to-100% select-none [&::-webkit-scrollbar]:hidden"
      >
        {/* Two empty rows above and below, so the first and last reach the middle. */}
        <div className="py-22">
          {values.map((one) => (
            <div key={one} className="flex h-11 snap-center items-center justify-end">
              <span
                className={cn(
                  "wheel-row font-pixel text-2xl tabular-nums",
                  one === value ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {format(one)}
              </span>
            </div>
          ))}
        </div>
      </div>
      <span aria-hidden className="min-w-8 text-sm text-muted-foreground">
        {unit}
      </span>
    </div>
  );
}
