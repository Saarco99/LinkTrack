import type { DeliveryChannel } from "@/server/db/schema/contacts";
import { decideSend, type PacingSettings } from "./pacing";
import { nextSendWindow, type SendWindow } from "./send-window";

/**
 * "Send in their morning": an approved email arrives between 09:00 and 11:00
 * in the recipient's time zone, on any day (PROJECT_CONTEXT §5, maintainer
 * decision 2026-12-19: no weekend rule). It only changes when a queued
 * email may go; pace and daily cap still apply on top and win.
 */
export const MORNING_WINDOW: SendWindow = {
  days: [1, 2, 3, 4, 5, 6, 7],
  startHour: 9,
  endHour: 11,
};

export type DeliveryPlan =
  | { kind: "morning" | "later"; at: Date }
  | {
      kind: "now";
      reason: "switched_off" | "not_email" | "no_time_zone" | "invalid_time_zone";
    };

/**
 * When an email approved at `now` may go out. `spread` (0 to 1, see
 * `deliverySpread`) places the person inside the window so a campaign does
 * not land in every inbox at 09:00 sharp. When the window is open but the
 * person's place in it has passed, the email goes at once; when today's
 * window has closed, it goes in the next one.
 *
 * A delay the artist picked for the person ("Send later") is a decision about
 * this very email, so it comes before the campaign's morning switch.
 */
export function planDelivery(input: {
  now: Date;
  channel: DeliveryChannel;
  deliverInMorning: boolean;
  /** Counted from `now`: the approval, or the moment the artist set it on a waiting email. */
  delayMinutes: number | null;
  timeZone: string | null;
  spread: number;
}): DeliveryPlan {
  // SoundCloud, Trackstack, Instagram and WhatsApp are sent by hand: the artist picks the moment.
  if (input.channel !== "email") return { kind: "now", reason: "not_email" };
  if (input.delayMinutes !== null) {
    return { kind: "later", at: new Date(input.now.getTime() + input.delayMinutes * 60_000) };
  }
  if (!input.deliverInMorning) return { kind: "now", reason: "switched_off" };
  const timeZone = input.timeZone?.trim() ?? "";
  if (timeZone === "") return { kind: "now", reason: "no_time_zone" };

  const window = nextSendWindow({ now: input.now, timeZone, window: MORNING_WINDOW });
  if (!window.ok) return { kind: "now", reason: "invalid_time_zone" };

  const opensAt = window.opensAt.getTime();
  const lengthSeconds = Math.floor((window.closesAt.getTime() - opensAt) / 1000);
  const spread = Number.isFinite(input.spread) ? input.spread : 0;
  const offsetSeconds = Math.min(
    lengthSeconds - 1,
    Math.max(0, Math.floor(spread * lengthSeconds)),
  );
  const slot = opensAt + offsetSeconds * 1000;
  return { kind: "morning", at: new Date(Math.max(slot, input.now.getTime())) };
}

/** `message.send_after`: null lets the email go as soon as pace and cap allow. */
export function sendAfterOf(plan: DeliveryPlan): Date | null {
  return plan.kind === "now" ? null : plan.at;
}

/**
 * A stable number in [0, 1) for a message, its place in the window. Derived
 * from the id rather than drawn at random, so the time the review step shows
 * before approval is the time the approval stores.
 */
export function deliverySpread(messageId: string): number {
  // FNV-1a, then the MurmurHash3 finaliser so ids that differ only in their
  // last characters still spread over the whole range.
  let hash = 0x811c9dc5;
  for (let index = 0; index < messageId.length; index++) {
    hash ^= messageId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 0x1_0000_0000;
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
