"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { HOLD_DONE_BUZZ_MS, holdPulses } from "@/lib/hold-vibration";
import { cn } from "@/lib/utils";

/** Long enough to be on purpose, short enough for a small removal. */
const HOLD_MS = 900;

/**
 * Screen readers and voice control press a button without holding it. Their
 * pointer has no size, or no pressure.
 */
function isAssisted(event: PointerEvent): boolean {
  return (
    (event.width === 0 && event.height === 0) ||
    (event.pointerType === "mouse" && event.pressure === 0)
  );
}

/** Does nothing where a website may not vibrate, such as on an iPhone. */
function vibrate(pattern: number | number[]) {
  navigator.vibrate?.(pattern);
}

const wantsLessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * For something that cannot be undone: hold it until the bar is full. Letting
 * go early does nothing but explain. A phone that can vibrate pulses along
 * with the bar (lib/hold-vibration.ts), since a finger covers most of it.
 * Works with a finger, a mouse, Enter and Space; a press that cannot be held
 * asks with the browser's own question.
 */
export function HoldButton({
  onHold,
  onShortPress,
  onHoldStart,
  hint,
  question,
  duration = HOLD_MS,
  fillClassName = "bg-destructive/60",
  filled = false,
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick" | "type"> & {
  onHold: () => void;
  /** Let go too early: the place to show the hint. */
  onShortPress: () => void;
  /** A new hold began: the place to hide an earlier hint. Keep the button still: leaving it lets go. */
  onHoldStart?: () => void;
  hint: string;
  question: string;
  /** How long to hold, in milliseconds. */
  duration?: number;
  /** The colour of the bar that fills while held. */
  fillClassName?: string;
  /** Keeps the bar full, such as while the held action is under way. */
  filled?: boolean;
}) {
  const hintId = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A finger, mouse or key started this press, so its click is not a question. */
  const held = useRef(false);
  const [holding, setHolding] = useState(false);

  const stop = () => {
    if (timer.current === null) return false;
    clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
    vibrate(0);
    return true;
  };
  const start = () => {
    held.current = true;
    if (timer.current !== null) return;
    setHolding(true);
    onHoldStart?.();
    if (!wantsLessMotion()) vibrate(holdPulses(duration));
    timer.current = setTimeout(() => {
      stop();
      vibrate(HOLD_DONE_BUZZ_MS);
      onHold();
    }, duration);
  };
  const letGo = () => {
    if (stop()) onShortPress();
  };
  /** Something else took over, such as a scroll or a switch to another app. */
  const abandon = () => {
    stop();
    held.current = false;
  };
  useEffect(
    () => () => {
      if (timer.current === null) return;
      clearTimeout(timer.current);
      vibrate(0);
    },
    [],
  );

  return (
    <>
      <Button
        {...props}
        type="button"
        aria-describedby={hintId}
        // A long press must not open a menu, select text or scroll the page.
        className={cn(
          "relative touch-none overflow-hidden [-webkit-touch-callout:none]",
          className,
        )}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          held.current = false;
          if (event.button === 0 && !isAssisted(event)) start();
        }}
        onPointerUp={letGo}
        onPointerLeave={letGo}
        onPointerCancel={abandon}
        onBlur={abandon}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          if (!event.repeat) start();
        }}
        onKeyUp={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          letGo();
          held.current = false;
        }}
        onClick={() => {
          if (!held.current && window.confirm(question)) onHold();
          held.current = false;
        }}
      >
        <span
          aria-hidden
          data-holding={holding || undefined}
          style={holding ? { transitionDuration: `${duration}ms` } : undefined}
          className={cn(
            "absolute inset-0 origin-left rtl:origin-right",
            fillClassName,
            holding || filled
              ? // Less motion: the bar still fills, in a few still steps.
                "scale-x-100 transition-transform ease-linear motion-reduce:ease-[steps(3,end)]"
              : "scale-x-0 transition-transform duration-150",
          )}
        />
        <span className="relative">{children}</span>
      </Button>
      <span id={hintId} className="sr-only">
        {hint}
      </span>
    </>
  );
}
