import { useEffect, useState, useSyncExternalStore } from "react";
import {
  browserHasNotifications,
  browserIsReachable,
  notificationsHere,
  type NotificationsHere,
} from "@/lib/phone-notifications";

function currentState(): NotificationsHere {
  const supported = browserHasNotifications();
  return notificationsHere({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone:
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    supported,
    permission: supported ? Notification.permission : "default",
  });
}

/** Somebody who allowed them in the browser's settings comes back to this page. */
function subscribe(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  window.addEventListener("focus", listener);
  return () => {
    document.removeEventListener("visibilitychange", listener);
    window.removeEventListener("focus", listener);
  };
}

/** What this browser can do; null on the server, which cannot know. */
export const useNotificationsHere = (): NotificationsHere | null =>
  useSyncExternalStore(subscribe, currentState, () => null);

/**
 * The server says on, but somebody may have cleared this browser's data or
 * taken the permission back. Then they are off here, whatever the server says.
 */
export function useIsOnHere(isOn: boolean, here: NotificationsHere | null) {
  const [isLost, setIsLost] = useState(false);
  // Turned on again after it was lost, the server's answer is the same as before.
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!isOn) return;
    let isCurrent = true;
    browserIsReachable()
      // Not to be asked is no reason to say that they are off.
      .catch(() => true)
      .then((reachable) => {
        if (isCurrent) setIsLost(!reachable);
      });
    return () => {
      isCurrent = false;
    };
  }, [isOn, here, turn]);
  const checkAgain = () => setTurn((last) => last + 1);
  return { isOnHere: isOn && !isLost, checkAgain };
}
