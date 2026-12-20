import {
  backupStatus,
  diskStatus,
  sendingStatus,
  type HealthStatus,
  type SendingState,
} from "./health-status";

/*
 * When the people who run the server get an email, and when they do not: one
 * email when a problem starts, one when it is over, and nothing in between.
 */

export const ALERT_KINDS = ["backup", "disk", "sending", "website"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

/** `unsure` is between the two limits: whatever was true before still is. */
export type AlertSignal = "fine" | "unsure" | "broken";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const ALERT_CHECK_EVERY_MS = 5 * MINUTE;

/**
 * How long a problem must last before the email, so that a restart, an update
 * or the server waking up after being off causes none. A minute short of a
 * whole number of checks, because checks are never exactly on time.
 */
const LASTS_MS: Record<AlertKind, number> = {
  // After the server was off at night, the missed backup starts late and takes a while.
  backup: HOUR - MINUTE,
  // An update needs extra room while it builds.
  disk: 30 * MINUTE - MINUTE,
  // Already half an hour old when it counts as broken.
  sending: 5 * MINUTE - MINUTE,
  // An update stops the website for a moment.
  website: 10 * MINUTE - MINUTE,
};

/** How long all must be well before the email that says so. */
const FINE_FOR_MS = 15 * MINUTE - MINUTE;

/**
 * A problem that returns within this time of "fixed" is a problem that comes
 * and goes. It is then only called fixed after the same time without trouble,
 * so it does not fill the inbox.
 */
export const COMES_BACK_MS = 24 * HOUR;

/** An email that did not go out is tried again, but not at every check. */
export const ALERT_RETRY_MS = HOUR;

const SIGNAL: Record<HealthStatus, AlertSignal> = { ok: "fine", warn: "unsure", bad: "broken" };

/**
 * Before the first backup, the time counts from when the server was set up,
 * so a new server is not reported on its first day.
 */
export function backupSignal(newest: Date | null, installedAt: Date, now: Date): AlertSignal {
  return SIGNAL[backupStatus(newest ?? installedAt, now)];
}

/** The gap keeps a disk that hovers around one number from sending email after email. */
export function diskSignal(usedRatio: number): AlertSignal {
  if (diskStatus(usedRatio) === "bad") return "broken";
  return usedRatio <= 0.85 ? "fine" : "unsure";
}

export function sendingSignal(state: SendingState, now: Date): AlertSignal {
  return SIGNAL[sendingStatus(state, now)];
}

/** What is remembered about one kind of problem. Every time is null when it does not apply. */
export interface AlertState {
  /** When a check first saw the problem. Null while there is none. */
  since: Date | null;
  /** When the email about it went out. */
  reportedAt: Date | null;
  /** When it first looked fixed again. */
  fineSince: Date | null;
  /** When an email was last tried that has not gone out yet. */
  lastAttemptAt: Date | null;
  /** When the last "it is fixed" email went out. */
  clearedAt: Date | null;
}

export type AlertStep =
  "nothing" | "remember" | "report" | "forget" | "remember_fine" | "still_broken" | "all_clear";

/** Whether the problem is back soon after an email said it was over. */
export function cameBack(state: AlertState): boolean {
  return (
    state.since !== null &&
    state.clearedAt !== null &&
    state.since.getTime() - state.clearedAt.getTime() < COMES_BACK_MS
  );
}

export function alertStep(
  kind: AlertKind,
  state: AlertState | null,
  signal: AlertSignal,
  now: Date,
): AlertStep {
  if (signal === "unsure") return "nothing";
  if (!state?.since) return signal === "broken" ? "remember" : "nothing";

  const passed = (from: Date, ms: number) => now.getTime() - from.getTime() >= ms;
  const mayTry = state.lastAttemptAt === null || passed(state.lastAttemptAt, ALERT_RETRY_MS);

  if (signal === "broken") {
    if (state.reportedAt !== null) return state.fineSince === null ? "nothing" : "still_broken";
    return passed(state.since, LASTS_MS[kind]) && mayTry ? "report" : "nothing";
  }
  if (state.reportedAt === null) return "forget";
  if (state.fineSince === null) return "remember_fine";
  const fineFor = cameBack(state) ? COMES_BACK_MS : FINE_FOR_MS;
  return passed(state.fineSince, fineFor) && mayTry ? "all_clear" : "nothing";
}
