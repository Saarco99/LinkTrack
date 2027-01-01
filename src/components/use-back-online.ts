import { useEffect, useEffectEvent } from "react";
import { serverAnswers } from "@/lib/reach-server";

const ASK_AGAIN_MS = 5000;

/**
 * Calls `onBack` once LinkTrack answers again, while `waits`. The browser's
 * own word is not enough: it does not know about a server that restarts, and
 * a page that is refreshed too early is lost to the browser's error page.
 */
export function useBackOnline(waits: boolean, onBack: () => void): void {
  const back = useEffectEvent(onBack);
  useEffect(() => {
    if (!waits) return;
    let isOver = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      clearTimeout(timer);
      if (!document.hidden && (await serverAnswers())) {
        if (isOver) return;
        isOver = true;
        back();
        return;
      }
      if (isOver) return;
      clearTimeout(timer);
      timer = setTimeout(look, ASK_AGAIN_MS);
    };
    const now = () => void look();
    timer = setTimeout(look, ASK_AGAIN_MS);
    window.addEventListener("online", now);
    document.addEventListener("visibilitychange", now);
    return () => {
      isOver = true;
      clearTimeout(timer);
      window.removeEventListener("online", now);
      document.removeEventListener("visibilitychange", now);
    };
  }, [waits]);
}
