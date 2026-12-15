/**
 * Sending limits of one mail account (`channel_account`). The database checks
 * guarantee whole numbers with `dailyCap` ≥ 1 and 0 ≤ min ≤ max.
 */
export type PacingSettings = {
  /** Sends allowed in any rolling 24 hours. */
  dailyCap: number;
  paceMinSeconds: number;
  paceMaxSeconds: number;
};

/** The daily cap is a rolling window of elapsed time, not a calendar day. */
export const DAILY_CAP_WINDOW_MS = 24 * 60 * 60 * 1000;

export type SendDecision =
  { action: "send" } | { action: "wait"; until: Date; reason: "pace" | "daily_cap" };

/**
 * Whether the account may send one more message at `now`. The caller holds
 * the account's row lock, so no other send is in flight.
 */
export function decideSend(input: {
  settings: PacingSettings;
  /** `channel_account.next_send_at`, set by `pickNextSendAt` after each send. */
  nextSendAt: Date | null;
  /**
   * `sent_at` of the account's most recent sends, in any order. The last
   * `dailyCap` of them are enough (`ORDER BY sent_at DESC LIMIT daily_cap`);
   * older ones change nothing.
   */
  recentSends: readonly Date[];
  now: Date;
}): SendDecision {
  const now = input.now.getTime();
  const newestFirst = input.recentSends.map((sentAt) => sentAt.getTime()).sort((a, b) => b - a);

  // The minimum gap counts from the last real send as well, so it holds
  // even when next_send_at is missing or was picked under older settings.
  const lastSend = newestFirst[0];
  const paceUntil = Math.max(
    input.nextSendAt?.getTime() ?? -Infinity,
    lastSend === undefined ? -Infinity : lastSend + input.settings.paceMinSeconds * 1000,
  );

  // The last 24 hours are full while the cap-th most recent send is younger
  // than 24 hours. A slot frees the moment it turns 24 hours old, which is
  // also when the window stops counting it. This holds after the artist
  // lowers the cap, too: the older sends in the window age out first.
  const capthNewest = newestFirst[input.settings.dailyCap - 1];
  const capUntil = capthNewest === undefined ? -Infinity : capthNewest + DAILY_CAP_WINDOW_MS;

  const until = Math.max(paceUntil, capUntil);
  if (until <= now) return { action: "send" };
  return {
    action: "wait",
    until: new Date(until),
    reason: capUntil >= paceUntil ? "daily_cap" : "pace",
  };
}

/**
 * `next_send_at` after a send: a random whole number of seconds between the
 * account's minimum and maximum gap, both included. `random` works like
 * `Math.random` and is injected so tests are deterministic.
 */
export function pickNextSendAt(input: {
  settings: PacingSettings;
  sentAt: Date;
  random: () => number;
}): Date {
  const { paceMinSeconds, paceMaxSeconds } = input.settings;
  const span = paceMaxSeconds - paceMinSeconds;
  const draw = Math.floor(input.random() * (span + 1));
  // A faulty random source must not push the gap outside the configured range.
  const extra = Number.isFinite(draw) ? Math.min(span, Math.max(0, draw)) : 0;
  return new Date(input.sentAt.getTime() + (paceMinSeconds + extra) * 1000);
}
