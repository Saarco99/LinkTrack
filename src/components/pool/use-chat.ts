"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatChange } from "@/app/pool/inbox/actions";
import { mergeMessages, withNewest } from "@/server/domain/pool-chat";
import type { ChatMessage, ChatView } from "@/server/services/pool-chats";
import type { WhichChat } from "./chat-panel";
import { useIsLookedAt } from "./use-is-looked-at";

/** How often an open chat asks for new messages, while somebody looks at it. */
const ASK_EVERY_MS = 5000;
/** Somebody signed out may sign in again in another tab. */
const ASK_SIGNED_OUT_MS = 30_000;

/** Why the page may know less than the server: no answer, or none for somebody signed out. */
export type ChatTrouble = "offline" | "signedOut";

interface Known {
  chat: ChatView;
  /** Everything read so far, also what is older than the newest messages in `chat`. */
  messages: ChatMessage[];
  hasOlder: boolean;
}

export type ChatState =
  | { status: "loading" | "gone" | ChatTrouble; known: null }
  /** `trouble`: what the last question met. It goes on asking. */
  | { status: "open"; known: Known; trouble: ChatTrouble | null };

/** The same shape as the server sends; it comes from this site alone. */
const chatIn = async (answer: Response) => (await answer.json()) as ChatView;

/**
 * One chat, or the one that a track would start. It asks for new messages with
 * plain requests, because Server Actions wait for each other and would hold up
 * a press on something else.
 */
export function useChat(where: WhichChat, initial: ChatView | null) {
  const [known, setKnown] = useState<Known | null>(
    initial && { chat: initial, messages: initial.messages, hasOlder: initial.hasOlder },
  );
  const [trouble, setTrouble] = useState<"gone" | ChatTrouble | null>(null);
  // The answer to a first message was lost: the chat may be there by now.
  const [isUnsure, setUnsure] = useState(false);
  const isGone = trouble === "gone";
  const lookedAt = useIsLookedAt();
  const chatId = known?.chat.id ?? where.chatId ?? null;
  const address = chatId
    ? `/pool/inbox/${chatId}/messages`
    : where.placeId
      ? `/pool/private/tracks/${where.placeId}/chat`
      : `/pool/tracks/${where.entryId}/chat`;
  // Not started yet: there is nothing to ask for until the first message.
  const isWaiting = known !== null && chatId === null && !isUnsure;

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
      let next = ASK_EVERY_MS;
      try {
        const answer = await fetch(address, {
          cache: "no-store",
          signal: left.signal,
          headers: etag.current ? { "If-None-Match": etag.current } : {},
        });
        if (answer.status === 404) return setTrouble("gone");
        if (answer.status === 401) {
          setTrouble("signedOut");
          next = ASK_SIGNED_OUT_MS;
        } else if (answer.status === 200) {
          const chat = await chatIn(answer);
          if (before === changes.current) {
            etag.current = answer.headers.get("etag");
            show(chat);
            setUnsure(false);
          }
        } else setTrouble(answer.status === 304 ? null : "offline");
      } catch {
        if (!left.signal.aborted) setTrouble("offline");
      }
      if (!left.signal.aborted) timer = setTimeout(ask, next);
    };
    void ask();
    return () => {
      left.abort();
      clearTimeout(timer);
    };
  }, [address, isGone, isWaiting, lookedAt, show]);

  /** Runs something that changes the chat, and shows the chat it answers with. Null when it failed. */
  const change = useCallback(
    async (work: () => Promise<ChatChange>): Promise<ChatChange> => {
      changes.current += 1;
      etag.current = null;
      const chat = await work().catch(() => null);
      changes.current += 1;
      if (chat === "gone") setTrouble("gone");
      else if (chat) show(chat);
      else setUnsure(true);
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
      ? { status: "open", known, trouble }
      : { status: trouble ?? "loading", known: null };
  return { state, change, loadOlder, lookedAt };
}
