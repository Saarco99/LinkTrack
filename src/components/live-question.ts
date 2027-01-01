import { useEffect, useSyncExternalStore } from "react";
import { useIsLookedAt } from "@/components/pool/use-is-looked-at";

const ASK_EVERY_MS = 15_000;
/** Two looks right after each other are one question. */
const SAME_LOOK_MS = 1000;
/** A window that heard an answer from another one leaves the next question to that one. */
const AFTER_THE_OTHER_MS = 1000;

/**
 * A small question to LinkTrack that an open page asks again and again, such
 * as "how much is new". An answer has the server's time: the later one is right.
 *
 * Only a page in front asks: at once when somebody comes back to it, then
 * every 15 seconds. Windows side by side tell each other the answer, so one of
 * them asks for all. Without a connection nothing is said and the next turn
 * tries again.
 */
export function createLiveQuestion<Answer extends { at: number }>(address: string) {
  let newest: Answer | null = null;
  // From the clock that never jumps, unlike the time of day.
  let askedAt = -Infinity;
  const watching = new Set<() => void>();
  let parts = 0;
  let stop = () => {};

  function hear(answer: Answer): void {
    if (newest && newest.at > answer.at) return;
    newest = answer;
    for (const changed of watching) changed();
  }

  async function ask(tell: (answer: Answer) => void): Promise<void> {
    askedAt = performance.now();
    try {
      const response = await fetch(address, { cache: "no-store" });
      if (!response.ok) return;
      // It comes from this site alone.
      const answer = (await response.json()) as Answer;
      hear(answer);
      tell(answer);
    } catch {
      // The next turn tries again.
    }
  }

  function begin(): () => void {
    const windows = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(address);
    let isOver = false;
    let timer: ReturnType<typeof setTimeout>;
    const tell = (answer: Answer) => {
      if (!isOver) windows?.postMessage(answer);
    };
    const turn = (atLeastMs: number) => {
      if (performance.now() - askedAt >= atLeastMs) void ask(tell);
      const next = askedAt + ASK_EVERY_MS - performance.now();
      timer = setTimeout(() => turn(ASK_EVERY_MS), Math.max(next, 1));
    };
    if (windows) {
      windows.onmessage = ({ data }: MessageEvent<Answer>) => {
        askedAt = performance.now() + AFTER_THE_OTHER_MS;
        hear(data);
      };
    }
    turn(SAME_LOOK_MS);
    return () => {
      isOver = true;
      clearTimeout(timer);
      windows?.close();
    };
  }

  /** Asks until the returned function is called; once for all parts of a page that need it. */
  function start(): () => void {
    if (parts === 0) stop = begin();
    parts += 1;
    return () => {
      parts -= 1;
      if (parts === 0) stop();
    };
  }

  const watch = (changed: () => void) => {
    watching.add(changed);
    return () => void watching.delete(changed);
  };

  return { hear, start, watch, newest: () => newest };
}

export type LiveQuestion<Answer extends { at: number }> = ReturnType<
  typeof createLiveQuestion<Answer>
>;

/** The newest of what the page came with and what was heard since. */
export function useLiveAnswer<Answer extends { at: number }>(
  question: LiveQuestion<Answer>,
  fromServer: Answer,
): Answer {
  const heard = useSyncExternalStore(question.watch, question.newest, () => null);
  return heard && heard.at > fromServer.at ? heard : fromServer;
}

/** Asks while the page is in front. */
export function useAsking<Answer extends { at: number }>(question: LiveQuestion<Answer>): void {
  const lookedAt = useIsLookedAt();
  useEffect(() => (lookedAt ? question.start() : undefined), [lookedAt, question]);
}
