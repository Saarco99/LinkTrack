"use client";

import { useEffect } from "react";
import { uploads } from "@/components/uploads/uploads";
import { authClient } from "@/lib/auth-client";
import { claimTyped, forgetEverythingUnsaved } from "@/lib/unsaved-work";

const CHANNEL = "linktrack-account";

/** Lets the other tabs know that this browser was just signed out. */
export function tellTabsSignedOut(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(null);
  channel.close();
}

/**
 * Every tab shares one session, but a tab keeps the menu and pages it already
 * has. Each tab says whose it is. A tab that hears another answer asks the
 * server who is signed in: when that is someone else, it loads again, so
 * nothing of the earlier account stays on screen. When it is still its own
 * account, the other tab is the old one and is told so.
 */
export function useOneAccount(userId: string): void {
  useEffect(() => {
    claimTyped(userId);
    const channel = new BroadcastChannel(CHANNEL);
    let asking = false;
    let gone = false;
    channel.onmessage = async (event: MessageEvent<unknown>) => {
      if (event.data === userId || asking) return;
      asking = true;
      const { data, error } = await authClient.getSession();
      asking = false;
      // Without an answer nothing is known, and what is typed here stays.
      if (gone || error) return;
      if (data?.user.id === userId) {
        channel.postMessage(userId);
        return;
      }
      // An upload of the earlier account cannot finish in the new session.
      uploads.stopAll();
      forgetEverythingUnsaved();
      window.location.reload();
    };
    channel.postMessage(userId);
    return () => {
      gone = true;
      channel.close();
    };
  }, [userId]);
}
