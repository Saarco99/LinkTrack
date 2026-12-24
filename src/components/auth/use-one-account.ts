"use client";

import { useEffect } from "react";
import { uploads } from "@/components/uploads/uploads";

/**
 * Every tab shares one session, but a tab keeps the menu and pages it already
 * has. When another tab shows a different account, this one loads again, so
 * nothing of the earlier account stays on screen.
 */
export function useOneAccount(userId: string): void {
  useEffect(() => {
    const channel = new BroadcastChannel("linktrack-account");
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (event.data === userId) return;
      // An upload of the earlier account cannot finish in the new session.
      uploads.stopAll();
      window.location.reload();
    };
    channel.postMessage(userId);
    return () => channel.close();
  }, [userId]);
}
