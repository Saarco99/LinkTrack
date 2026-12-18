export type HealthStatus = "ok" | "warn" | "bad";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function byAge(last: Date | null, now: Date, okWithin: number, warnWithin: number): HealthStatus {
  if (!last) return "bad";
  const age = now.getTime() - last.getTime();
  if (age <= okWithin) return "ok";
  return age <= warnWithin ? "warn" : "bad";
}

/** Plans can promise more storage than the disk holds, so the admin is warned early. */
export function diskStatus(usedRatio: number): HealthStatus {
  if (usedRatio >= 0.95) return "bad";
  return usedRatio >= 0.8 ? "warn" : "ok";
}

/** The worker's health job runs every 5 minutes; two missed runs is a warning. */
export function workerStatus(lastHeartbeat: Date | null, now: Date): HealthStatus {
  return byAge(lastHeartbeat, now, 10 * MINUTE, 30 * MINUTE);
}

/** Backups run nightly; a little slack for a slow night, then one missed night warns. */
export function backupStatus(newest: Date | null, now: Date): HealthStatus {
  return byAge(newest, now, 26 * HOUR, 50 * HOUR);
}
