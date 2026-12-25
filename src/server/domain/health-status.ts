export type HealthStatus = "ok" | "warn" | "bad";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function byAge(last: Date | null, now: Date, okWithin: number, warnWithin: number): HealthStatus {
  if (!last) return "bad";
  const age = now.getTime() - last.getTime();
  if (age <= okWithin) return "ok";
  return age <= warnWithin ? "warn" : "bad";
}

// "bad" is also when the site admins get an email (server-alerts.ts), so the
// screen and the email never disagree.

/** Plans can promise more storage than the disk holds, so the admin is warned early. */
export function diskStatus(usedRatio: number): HealthStatus {
  if (usedRatio >= 0.9) return "bad";
  return usedRatio >= 0.8 ? "warn" : "ok";
}

/** The worker's health job runs every 5 minutes; two missed runs is a warning. */
export function workerStatus(lastHeartbeat: Date | null, now: Date): HealthStatus {
  return byAge(lastHeartbeat, now, 10 * MINUTE, 30 * MINUTE);
}

export interface SendingState {
  /** When the worker last finished its health job, or null when it never has. */
  lastHeartbeat: Date | null;
  /** The last moment its email jobs were on time, or null when it had none yet. */
  onTimeAt: Date | null;
}

/**
 * The worker can be alive and still not send: its queue is stuck, or the job
 * that looks for waiting emails keeps failing.
 */
export function sendingStatus(state: SendingState, now: Date): HealthStatus {
  const alive = workerStatus(state.lastHeartbeat, now);
  if (alive === "bad" || state.onTimeAt === null) return alive;
  const queue = workerStatus(state.onTimeAt, now);
  return queue === "ok" ? alive : queue;
}

/**
 * Backups run nightly; a little slack for a slow night, then one missed night
 * is bad. Backups that never leave the server are lost with it, so that is a
 * warning, but it never makes a missing backup look less serious.
 */
export function backupStatus(newest: Date | null, now: Date, offsite?: boolean): HealthStatus {
  const status = byAge(newest, now, 26 * HOUR, 30 * HOUR);
  return status === "ok" && offsite === false ? "warn" : status;
}

/**
 * Whether the last backup was also copied off the server, from the status file
 * that scripts/server/backup.sh writes. Undefined when the file does not say,
 * as with one from an earlier version, or says something else.
 */
export function offsiteCopy(statusFile: string): boolean | undefined {
  if (/^off-site: google-cloud$/m.test(statusFile)) return true;
  return /^off-site: none$/m.test(statusFile) ? false : undefined;
}

/**
 * A personal copy without a licence is normal for a self-hoster. A licence
 * that is set and does not count is not: on the hosted site it closes sign-up.
 * A personal copy with several accounts keeps them, but someone should know.
 */
export function licenceStatus(
  state: "licensed" | "missing" | "invalid" | "wrong_host" | "expired",
  accounts: number,
): HealthStatus {
  if (state === "licensed") return "ok";
  if (state !== "missing") return "bad";
  return accounts > 1 ? "warn" : "ok";
}
