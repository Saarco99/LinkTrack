import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent } from "react";
import { useRefresh } from "@/components/use-refresh";
import { loadPage } from "@/lib/full-page-load";
import { noticePathOr } from "@/lib/notice-paths";
import { hearPresses, openPathOf } from "@/lib/notification-press";
import { tellVisit } from "@/lib/phone-notifications";
import { hasTypedText, watchTypedText } from "@/lib/typed-text";
import { askAboutUnsavedWork, hasUnsavedWork } from "@/lib/unsaved-work";

const pageOf = (pressed: unknown) => noticePathOr(pressed) ?? "/dashboard";
const pageNow = () => window.location.pathname + window.location.search;

/**
 * Says that LinkTrack is open in this browser, which keeps its notifications
 * with the person who uses it and starts their numbers again (ADR-0009).
 * `sessionId` is null where nobody is signed in. It is the id of the session,
 * which opens nothing, and not its token.
 *
 * It also hears when somebody pressed a notification while this window was open
 * (public/notifications.js), and goes to its page. With text on this page that
 * may not be saved, `ask` gets the way there. Without `ask` there is nothing to
 * lose, as on the sign-in page.
 */
export function useVisit(sessionId: string | null, ask?: (go: () => void) => void): void {
  const router = useRouter();
  const refresh = useRefresh();

  // Without storage or a connection, the next page says it.
  const tell = useEffectEvent(async (pressed: boolean) => {
    const visit = await tellVisit(sessionId, { pressed }).catch(() => null);
    if (visit?.changed) router.refresh();
    return visit?.signedIn ?? null;
  });
  const onPress = useEffectEvent(async (pressed: unknown) => {
    const path = pageOf(pressed);
    const signedIn = await tell(true);
    if (signedIn !== false && pageNow() === path) return refresh();
    const go = () =>
      signedIn === false || sessionId === null
        ? // Over the sign-in, which keeps the page for after it.
          loadPage(openPathOf(path))
        : router.push(path);
    if (!ask || !(hasUnsavedWork() || hasTypedText())) return go();
    askAboutUnsavedWork();
    ask(go);
  });

  useEffect(() => {
    const onFront = () => {
      if (document.visibilityState === "visible") void tell(false);
    };
    onFront();
    // A window behind another one is still visible, so both.
    document.addEventListener("visibilitychange", onFront);
    window.addEventListener("focus", onFront);
    const stopHearing = hearPresses({
      answer: (path) => (pageNow() === pageOf(path) ? "there" : "here"),
      open: (path) => void onPress(path),
    });
    const stopWatching = watchTypedText();
    return () => {
      document.removeEventListener("visibilitychange", onFront);
      window.removeEventListener("focus", onFront);
      stopHearing();
      stopWatching();
    };
  }, [sessionId]);
}
