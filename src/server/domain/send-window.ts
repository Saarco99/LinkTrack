/** ISO weekday: 1 is Monday, 7 is Sunday. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * Local hours in the recipient's time zone when a message may arrive, such
 * as weekday mornings (PROJECT_CONTEXT §5). Windows do not cross midnight.
 */
export type SendWindow = {
  days: readonly IsoWeekday[];
  /** Hour the window opens, 0–23. */
  startHour: number;
  /** Hour the window closes, 1–24, after `startHour`. */
  endHour: number;
};

export type SendWindowError = "invalid_time_zone" | "invalid_window";

export type SendWindowResult = { ok: true; at: Date } | { ok: false; reason: SendWindowError };

export type SendWindowBounds =
  { ok: true; opensAt: Date; closesAt: Date } | { ok: false; reason: SendWindowError };

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The earliest moment from `now` that falls inside the window in `timeZone`
 * (an IANA name): `now` itself when it is already inside. Which zone to use
 * when the recipient's is unknown is the caller's choice.
 */
export function earliestInSendWindow(input: {
  now: Date;
  timeZone: string;
  window: SendWindow;
}): SendWindowResult {
  const bounds = nextSendWindow(input);
  if (!bounds.ok) return bounds;
  return { ok: true, at: new Date(Math.max(input.now.getTime(), bounds.opensAt.getTime())) };
}

/**
 * The window that is open at `now`, or else the next one to open, as two
 * instants. `opensAt` is before `now` when the window is already open.
 */
export function nextSendWindow(input: {
  now: Date;
  timeZone: string;
  window: SendWindow;
}): SendWindowBounds {
  const { days, startHour, endHour } = input.window;
  const hoursAreValid =
    Number.isInteger(startHour) &&
    Number.isInteger(endHour) &&
    startHour >= 0 &&
    endHour <= 24 &&
    startHour < endHour;
  if (!hoursAreValid) return { ok: false, reason: "invalid_window" };

  const offsetAt = offsetReader(input.timeZone);
  if (offsetAt === null) return { ok: false, reason: "invalid_time_zone" };

  const now = input.now.getTime();
  const today = new Date(now + offsetAt(now));
  // A week and a day: today's window may already be over, and the same
  // weekday comes round again seven days later.
  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const midnight = Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() + dayOffset,
    );
    const weekday = (new Date(midnight).getUTCDay() || 7) as IsoWeekday;
    if (!days.includes(weekday)) continue;
    const end = instantOf(midnight + endHour * HOUR_MS, offsetAt);
    if (now < end) {
      return {
        ok: true,
        opensAt: new Date(instantOf(midnight + startHour * HOUR_MS, offsetAt)),
        closesAt: new Date(end),
      };
    }
  }
  // Only reached when the window allows no day at all.
  return { ok: false, reason: "invalid_window" };
}

/**
 * The first instant of a day (`YYYY-MM-DD`) in `timeZone`, or of the day
 * `addDays` later. A zone this server does not know counts as UTC.
 */
export function startOfLocalDay(date: string, timeZone: string, addDays = 0): Date {
  const midnight = Date.parse(`${date}T00:00:00.000Z`) + addDays * DAY_MS;
  const offsetAt = offsetReader(timeZone);
  return new Date(offsetAt === null ? midnight : instantOf(midnight, offsetAt));
}

/** Milliseconds the zone's clock is ahead of UTC at an instant, or null for an unknown zone. */
function offsetReader(timeZone: string): ((instant: number) => number) | null {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    return null;
  }
  return (instant) => {
    const whole = Math.floor(instant / 1000) * 1000;
    const parts = format.formatToParts(whole);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((p) => p.type === type)?.value);
    const wall = Date.UTC(
      part("year"),
      part("month") - 1,
      part("day"),
      part("hour"),
      part("minute"),
      part("second"),
    );
    return wall - whole;
  };
}

/**
 * The instant at which the local clock shows `wall` (a local time written as
 * if it were UTC). The offsets a day before and after cover a daylight saving
 * change in between. When the clock falls back and shows `wall` twice, the
 * first one wins; when it springs forward over `wall`, the answer is the
 * moment of the jump, the first instant past `wall`.
 */
function instantOf(wall: number, offsetAt: (instant: number) => number): number {
  const before = offsetAt(wall - DAY_MS);
  const after = offsetAt(wall + DAY_MS);
  for (const candidate of [wall - Math.max(before, after), wall - Math.min(before, after)]) {
    if (candidate + offsetAt(candidate) === wall) return candidate;
  }
  return wall - before;
}
