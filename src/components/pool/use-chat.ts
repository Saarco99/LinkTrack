"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { mergeMessages, withNewest } from "@/server/domain/pool-chat";
import type { ChatMessage, ChatView } from "@/server/services/pool-chats";

/** How often an open chat asks for new messages, while somebody looks at it. */
const ASK_EVERY_MS = 5000;

const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};

/** Whether the page is in front. */
export const useIsLookedAt = (): boolean =>
  useSyncExternalStore(
    onVisibility,
    () => document.visibilityState === "visible",
    () => false,
  );

interface Known {
  chat: ChatView;
  /** Everything read so far, also what is older than the newest messages in `chat`. */
  messages: ChatMessage[];
  hasOlder: boolean;
}

export type ChatState =
  | { status: "loading" | "gone" | "offline"; known: null }
  /** `isLate`: the last question got no answer. It goes on asking. */
  | { status: "open"; known: Known; isLate: boolean };

/** The same shape as the server sends; it comes from this site alone. */
const chatIn = async (answer: Response) => (await answer.json()) as ChatView;

/**
 * One chat, or the one that a track would start. It asks for new messages with
 * plain requests, because Server Actions wait for each other and would hold up
 * a press on something else.
 */
export function useChat(
  where: { chatId: string; entryId?: undefined } | { chatId?: undefined; entryId: string },
  initial: ChatView | null,
) {
  const [known, setKnown] = useState<Known | null>(
    initial && { chat: initial, messages: initial.messages, hasOlder: initial.hasOlder },
  );
  const [trouble, setTrouble] = useState<"gone" | "offline" | null>(null);
  const isGone = trouble === "gone";
  const lookedAt = useIsLookedAt();
  const chatId = known?.chat.id ?? where.chatId ?? null;
  const address = chatId ? `/pool/inbox/${chatId}/messages` : `/pool/tracks/${where.entryId}/chat`;
  // Not started yet: there is nothing to ask for until the first message.
  const isWaiting = known !== null && chatId === null;

  const show = useCallback((chat: ChatView) => {
    setTrouble(null);
    setKnown((before) => ({ chat, ...withNewest(before, chat) }));
  }, []);

  // An answer that was asked before a change here knows less than the page.
  const changes = useRef(0);
  const etag = useRef<string | null>(null);

  useEffect(() => {
    if (!lookedAt || isWaiting || isGone) return;
    const left = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const before = changes.current;
      try {
        const answer = await fetch(address, {
          cache: "no-store",
          signal: left.signal,
          headers: etag.current ? { "If-None-Match": etag.current } : {},
        });
        if (answer.status === 401 || answer.status === 404) return setTrouble("gone");
        if (answer.status === 200) {
          const chat = await chatIn(answer);
          if (before === changes.current) {
            etag.current = answer.headers.get("etag");
            show(chat);
          }
        } else setTrouble(answer.status === 304 ? null : "offline");
      } catch {
        if (!left.signal.aborted) setTrouble("offline");
      }
      if (!left.signal.aborted) timer = setTimeout(ask, ASK_EVERY_MS);
    };
    void ask();
    return () => {
      left.abort();
      clearTimeout(timer);
    };
  }, [address, isGone, isWaiting, lookedAt, show]);

  /** Runs something that changes the chat, and shows the chat it answers with. */
  const change = useCallback(
    async (work: () => Promise<ChatView | null>): Promise<ChatView | null> => {
      changes.current += 1;
      etag.current = null;
      const chat = await work();
      changes.current += 1;
      if (chat) show(chat);
      return chat;
    },
    [show],
  );

  /** Reads the messages before the oldest one. False when that did not work. */
  const loadOlder = async (): Promise<boolean> => {
    const oldest = known?.messages[0];
    if (!oldest || !chatId) return false;
    try {
      const answer = await fetch(`/pool/inbox/${chatId}/messages?before=${oldest.id}`, {
        cache: "no-store",
      });
      if (!answer.ok) return false;
      const older = await chatIn(answer);
      setKnown(
        (now) =>
          now && {
            ...now,
            messages: mergeMessages(older.messages, now.messages),
            hasOlder: older.hasOlder,
          },
      );
      return true;
    } catch {
      return false;
    }
  };

  const state: ChatState = isGone
    ? { status: "gone", known: null }
    : known
      ? { status: "open", known, isLate: trouble === "offline" }
      : { status: trouble ?? "loading", known: null };
  return { state, change, loadOlder, lookedAt };
}
