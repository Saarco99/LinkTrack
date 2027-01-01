"use client";

import { useEffect } from "react";
import { createLiveQuestion, useAsking, useLiveAnswer } from "@/components/live-question";
import { useRefresh } from "@/components/use-refresh";

export interface HomeState {
  /** Another one when something on Home is new. */
  state: string;
  /** The server's time in milliseconds. */
  at: number;
}

const question = createLiveQuestion<HomeState>("/dashboard/state");

/** Home shows what happens while it is open. The whole page is read again only when something did. */
export function FollowHome({ page }: { page: HomeState }) {
  const refresh = useRefresh();
  const newest = useLiveAnswer(question, page);
  useAsking(question);
  // Every answer counts, not every change: without a connection the next one tries again.
  useEffect(() => {
    if (newest.state !== page.state) void refresh();
  }, [newest, page.state, refresh]);
  return null;
}
