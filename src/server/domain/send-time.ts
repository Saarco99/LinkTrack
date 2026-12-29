import type { DeliveryChannel } from "@/server/db/schema/contacts";
import { decideSend, type PacingSettings } from "./pacing";

/**
 * `message.send_after` for an email approved, or changed, at `now`: the delay
 * the artist picked for it ("Send later"). Null lets it go as soon as pace and
 * daily cap allow, which still apply on top of a delay. SoundCloud, Trackstack,
 * Instagram and WhatsApp are sent by hand, so the artist picks the moment.
 */
export function sendAfter(input: {
  now: Date;
  channel: DeliveryChannel;
  delayMinutes: number | null;
}): Date | null {
  if (input.channel !== "email" || input.delayMinutes === null) return null;
  return new Date(input.now.getTime() + input.delayMinutes * 60_000);
}

/** Whether `Intl` can show times in this zone; stored zones may predate the runtime's data. */
export function isKnownTimeZone(timeZone: string | null): timeZone is string {
  if (!timeZone?.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * About when each queued email goes out, for the review step: the queue in
 * the send job's order (due time, then id), each sent when it is due and
 * pace and the rolling daily cap allow it. The real gap between two sends
 * is random, so this uses the average gap.
 */
export function estimateSendTimes(input: {
  now: Date;
  settings: PacingSettings;
  nextSendAt: Date | null;
  recentSends: readonly Date[];
  /** `dueAt`: `send_after`, or when it was queued (or would be) without one. */
  queue: readonly { id: string; dueAt: Date }[];
}): Map<string, Date> {
  const { settings } = input;
  const averageGapMs = ((settings.paceMinSeconds + settings.paceMaxSeconds) / 2) * 1000;
  const ordered = [...input.queue].sort(
    (a, b) => a.dueAt.getTime() - b.dueAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  let sends = [...input.recentSends];
  let nextSendAt = input.nextSendAt;
  const times = new Map<string, Date>();
  for (const entry of ordered) {
    const due = new Date(Math.max(input.now.getTime(), entry.dueAt.getTime()));
    const decision = decideSend({ settings, nextSendAt, recentSends: sends, now: due });
    const at = decision.action === "send" ? due : decision.until;
    times.set(entry.id, at);
    // Only the newest `dailyCap` sends can hold the cap, as in the send job.
    sends = [...sends, at].sort((a, b) => b.getTime() - a.getTime()).slice(0, settings.dailyCap);
    nextSendAt = new Date(at.getTime() + averageGapMs);
  }
  return times;
}
