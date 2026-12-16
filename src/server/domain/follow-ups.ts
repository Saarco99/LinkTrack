const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

export const FOLLOW_UP_DELAY_DAYS = 7;
/**
 * Only messages sent within this many days get a follow-up draft. A nudge
 * weeks later reads as spam, and without a bound every old campaign would get
 * drafts the day this feature is installed.
 */
export const FOLLOW_UP_MAX_AGE_DAYS = 30;

/** The default follow-up draft time, rounded up to the date/time picker's minute. */
export function defaultFollowUpAt(sentAt: Date): Date {
  const earliest = sentAt.getTime() + FOLLOW_UP_DELAY_DAYS * DAY_MS;
  return new Date(Math.ceil(earliest / MINUTE_MS) * MINUTE_MS);
}

/**
 * The latest time a follow-up draft can be scheduled, down to the picker's
 * minute. It stays an hour inside the cut-off, so a sweep that runs a little
 * late still finds the message.
 */
export function latestFollowUpAt(sentAt: Date): Date {
  const latest = sentAt.getTime() + FOLLOW_UP_MAX_AGE_DAYS * DAY_MS - HOUR_MS;
  return new Date(Math.floor(latest / MINUTE_MS) * MINUTE_MS);
}

/** Messages sent before this moment are too old for a follow-up draft. */
export function followUpSentAfter(now: Date): Date {
  return new Date(now.getTime() - FOLLOW_UP_MAX_AGE_DAYS * DAY_MS);
}

export function followUpSubject(prefix: string, subject: string): string {
  return `${prefix}${subject}`.slice(0, 200);
}

type DateTimeResult =
  { ok: true; date: Date } | { ok: false; reason: "invalid_date_time" | "invalid_time_zone" };

/** Formats an instant as the value expected by an HTML `datetime-local` input. */
export function formatDateTimeLocal(date: Date, timeZone: string): string | null {
  const formatter = dateTimeFormatter(timeZone);
  if (!formatter) return null;
  const parts = formatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  const hour = part("hour");
  const minute = part("minute");
  if (!year || !month || !day || !hour || !minute) return null;
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

/** Converts a workspace-local picker value to UTC, refusing nonexistent DST times. */
export function parseDateTimeLocal(value: string, timeZone: string): DateTimeResult {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  const formatter = dateTimeFormatter(timeZone);
  if (!formatter) return { ok: false, reason: "invalid_time_zone" };
  if (!match) return { ok: false, reason: "invalid_date_time" };

  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const wallTime = Date.UTC(year, month - 1, day, hour, minute);
  const wallDate = new Date(wallTime);
  if (
    wallDate.getUTCFullYear() !== year ||
    wallDate.getUTCMonth() !== month - 1 ||
    wallDate.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    return { ok: false, reason: "invalid_date_time" };
  }

  const offsetAt = (instant: number) => {
    const parts = formatter.formatToParts(new Date(instant));
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((item) => item.type === type)?.value);
    const localTime = Date.UTC(
      part("year"),
      part("month") - 1,
      part("day"),
      part("hour"),
      part("minute"),
    );
    return localTime - instant;
  };
  const before = offsetAt(wallTime - DAY_MS);
  const after = offsetAt(wallTime + DAY_MS);
  const candidates = [wallTime - Math.max(before, after), wallTime - Math.min(before, after)];
  const instant =
    candidates.find((candidate) => offsetAt(candidate) + candidate === wallTime) ?? candidates[0];
  if (instant === undefined || formatDateTimeLocal(new Date(instant), timeZone) !== value) {
    return { ok: false, reason: "invalid_date_time" };
  }
  return { ok: true, date: new Date(instant) };
}

function dateTimeFormatter(timeZone: string): Intl.DateTimeFormat | null {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return null;
  }
}
