import "server-only";
import { processState } from "@/lib/process-state";

/**
 * Answers with sound that somebody has open. Bytes are added up when an answer
 * ends, so many at once would all pass the limit of a day.
 */
export function openAnswers(name: string, each: number) {
  const open = processState(name, () => new Map<string, number>());
  /** Takes a place for one more, and gives back what frees it; null when all are taken. */
  return (who: string): (() => void) | null => {
    const now = open.get(who) ?? 0;
    if (now >= each) return null;
    open.set(who, now + 1);
    return () => {
      const left = (open.get(who) ?? 1) - 1;
      if (left > 0) open.set(who, left);
      else open.delete(who);
    };
  };
}
