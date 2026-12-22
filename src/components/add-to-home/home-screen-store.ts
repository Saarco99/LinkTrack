import { useSyncExternalStore } from "react";
import { homeScreenWay, type HomeScreenWay } from "@/lib/home-screen";

/** Chrome's install prompt event; not in the DOM typings yet. */
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISSED_KEY = "linktrack:add-to-home:dismissed";
const STANDALONE = "(display-mode: standalone)";

let waitingPrompt: BeforeInstallPromptEvent | null = null;
let installedNow = false;
let dismissedNow = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/*
 * Chrome fires `beforeinstallprompt` once per page load, often before the Home
 * card is on screen, so the listener is added as soon as this module loads (the
 * app's navigation imports it).
 */
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    // Keeps Chrome's own mini bar away: the app shows its own button.
    event.preventDefault();
    waitingPrompt = event as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    waitingPrompt = null;
    installedNow = true;
    emit();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const media = window.matchMedia(STANDALONE);
  media.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", listener);
  };
}

function currentWay(): HomeScreenWay {
  const standalone =
    installedNow ||
    window.matchMedia(STANDALONE).matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return homeScreenWay({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone,
    hasPrompt: waitingPrompt !== null,
  });
}

function readDismissed(): boolean {
  if (dismissedNow) return true;
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    // Private modes can block storage; the card then simply shows again.
    return false;
  }
}

/** How this browser can add LinkTrack to the home screen; `none` on the server. */
export function useHomeScreenWay(): HomeScreenWay {
  return useSyncExternalStore(subscribe, currentWay, () => "none");
}

/** Whether the artist chose "Not now" on the Home card; `true` on the server. */
export function useHomeScreenDismissed(): boolean {
  return useSyncExternalStore(subscribe, readDismissed, () => true);
}

export function dismissHomeScreenCard() {
  dismissedNow = true;
  try {
    window.localStorage.setItem(DISMISSED_KEY, "1");
  } catch {
    // Without storage the card stays hidden until the next page load only.
  }
  emit();
}

/** Opens the browser's own install prompt. One prompt can be used only once. */
export async function runInstallPrompt(): Promise<void> {
  const event = waitingPrompt;
  if (!event) return;
  waitingPrompt = null;
  await event.prompt();
  const { outcome } = await event.userChoice;
  if (outcome === "accepted") installedNow = true;
  emit();
}
