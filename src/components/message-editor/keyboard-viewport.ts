"use client";

import { useEffect, useSyncExternalStore, type RefObject } from "react";

/** The browser's own bars come and go too, and are never this tall. */
const KEYBOARD_MIN_HEIGHT = 150;

function watchViewport(onChange: () => void): () => void {
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", onChange);
  viewport?.addEventListener("scroll", onChange);
  return () => {
    viewport?.removeEventListener("resize", onChange);
    viewport?.removeEventListener("scroll", onChange);
  };
}

function keyboardCoversPage(): boolean {
  const viewport = window.visualViewport;
  if (!viewport) return false;
  const seen = viewport.height * viewport.scale;
  return document.documentElement.clientHeight - seen > KEYBOARD_MIN_HEIGHT;
}

/** Whether a phone's keyboard covers the lower part of the page. */
export function useKeyboardOpen(): boolean {
  return useSyncExternalStore(watchViewport, keyboardCoversPage, () => false);
}

/** The row of buttons with the space around it, in pixels. */
const ROW = 80;

/**
 * Keeps a `fixed top-0` element right above the phone's keyboard. The keyboard
 * covers the page without making it smaller, so `bottom: 0` is behind it.
 */
export function usePinToKeyboard(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const place = () => {
      const viewport = window.visualViewport;
      const element = ref.current;
      if (!viewport || !element) return;
      const edge = viewport.offsetTop + viewport.height;
      element.style.transform = `translateY(calc(${edge}px - 100%))`;
      // On a phone held sideways little is left: a list in it must fit there.
      element.style.setProperty("--room", `${viewport.height - ROW}px`);
    };
    place();
    return watchViewport(place);
  }, [ref]);
}

/** Below the top of the screen, where the page's own header is. */
const TOP_EDGE = 72;

/** What the page keeps free at the bottom for the bar that stands there now. */
function bottomEdge(): number {
  return parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
}

/** Whether the caret can be seen, so that nothing has to scroll for it. */
export function caretInSight(): boolean {
  const selection = document.getSelection();
  if (selection === null || selection.rangeCount === 0) return false;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  // Browsers measure a caret beside a tag or on an empty line as nothing.
  const box =
    rect.height > 0
      ? rect
      : (selection.anchorNode instanceof Element
          ? selection.anchorNode
          : selection.anchorNode?.parentElement
        )?.getBoundingClientRect();
  if (!box) return false;
  const top = window.visualViewport?.offsetTop ?? 0;
  const bottom = top + (window.visualViewport?.height ?? window.innerHeight);
  return box.top >= top + TOP_EDGE && box.bottom <= bottom - bottomEdge();
}
