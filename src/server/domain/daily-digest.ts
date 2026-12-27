import { z } from "zod";
import { localDateIn } from "./release-day";
import { nextSendWindow, startOfLocalDay, type SendWindow } from "./send-window";

export const dailyDigestPreferenceSchema = z.enum(["on", "off"]);

export type DailyDigestChangeError = "invalid" | "notOwner" | "unavailable";

/**
 * The digest goes to the workspace owner's own inbox, so only the owner may
 * turn it on or off, and only while the instance has a mailer to send it.
 */
export function decideDailyDigestChange(input: {
  role: string;
  mailerEnabled: boolean;
  value: unknown;
}): { ok: true; enabled: boolean } | { ok: false; error: DailyDigestChangeError } {
  if (input.role !== "owner") return { ok: false, error: "notOwner" };
  if (!input.mailerEnabled) return { ok: false, error: "unavailable" };
  const parsed = dailyDigestPreferenceSchema.safeParse(input.value);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return { ok: true, enabled: parsed.data === "on" };
}

export interface DailyDigestActivity {
  opens: number;
  /** Links whose SoundCloud link was pressed; these are opens too, never plays. */
  soundcloud: number;
  plays: number;
  feedback: number;
  replies: number;
}

export interface DailyDigestDeliveryResult {
  sent: number;
  /** Due, but already sent, being sent, or finally failed earlier. */
  skipped: number;
  /** Refused for good, or may have arrived: not sent again. */
  failed: number;
  /** Certainly not delivered; the job runs again to retry these. */
  retryable: number;
}

/**
 * A digest that keeps failing is tried this often, then left. The hourly runs
 * and their retries make that about four hours.
 */
export const MAX_DAILY_DIGEST_ATTEMPTS = 12;

/**
 * From 9:00 until midnight, not only at 9:00: a digest held up by a stopped
 * worker still arrives that day, and so does the one of an artist whose new
 * time zone is already past 9:00 when they choose it.
 */
const DIGEST_HOURS: SendWindow = { days: [1, 2, 3, 4, 5, 6, 7], startHour: 9, endHour: 24 };

export interface DigestDay {
  /** The day the digest covers in the owner's zone, as YYYY-MM-DD. */
  date: string;
  start: Date;
  /** The next local midnight: 23 or 25 hours later when the clocks change. */
  end: Date;
}

/**
 * The day to report on when it is 9:00 or later in the owner's zone, which is
 * the whole local day before; null earlier in the morning. A zone this server
 * does not know counts as UTC.
 */
export function dueDigestDay(now: Date, timeZone: string): DigestDay | null {
  const hours = (zone: string) => nextSendWindow({ now, timeZone: zone, window: DIGEST_HOURS });
  const inZone = hours(timeZone);
  const today = inZone.ok ? inZone : hours("UTC");
  if (!today.ok || today.opensAt > now) return null;
  const end = startOfLocalDay(localDateIn(now, timeZone), timeZone);
  // The moment before midnight is in the day before, however long that day was.
  const date = localDateIn(new Date(end.getTime() - 1), timeZone);
  return { date, start: startOfLocalDay(date, timeZone), end };
}
