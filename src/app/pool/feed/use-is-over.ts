import { useEffect, useState } from "react";

/** The longest wait a browser's timer can hold. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** True once the time is over, also after a phone slept through the end. Null never ends. */
export function useIsOver(endsAt: number | null): boolean {
  const [overAt, setOverAt] = useState<number | null>(null);
  useEffect(() => {
    if (endsAt === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const left = endsAt - Date.now();
      if (left <= 0) setOverAt(endsAt);
      else timer = setTimeout(check, Math.min(left, LONGEST_TIMER_MS));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [endsAt]);
  return endsAt !== null && overAt === endsAt;
}
