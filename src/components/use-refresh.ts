import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { serverAnswers } from "@/lib/reach-server";

/**
 * `router.refresh()` that first asks whether LinkTrack answers. Without a
 * connection, Next.js would leave the page for the browser's own error page.
 * For every refresh that does not follow an answer of the server directly.
 * Nothing happens without an answer, or once the component is gone.
 */
export function useRefresh(): () => Promise<void> {
  const router = useRouter();
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  return useCallback(async () => {
    if ((await serverAnswers()) && isHere.current) router.refresh();
  }, [router]);
}
