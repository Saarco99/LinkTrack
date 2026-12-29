import { z } from "zod";

/** `workspace.timezone` starts as this, until a browser says where its clock is. */
export const UNKNOWN_TIME_ZONE = "UTC";

/**
 * A real IANA zone, returned in this server's spelling. Abbreviations and
 * offsets are refused even where `Intl` accepts them: "EST" resolves to
 * America/Panama and "+01:00" is fixed, so neither follows daylight saving
 * time, and a release day would start an hour off for half of the year.
 */
function realTimeZone(name: string): string | null {
  if (!/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/.test(name) && name !== UNKNOWN_TIME_ZONE) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

const sentSchema = z.object({ timeZone: z.string().max(100) });

/**
 * The zone a browser sent, at sign-up or later, or undefined when it sent none
 * or nonsense. Nothing is refused over it: the account then has no zone yet.
 */
export function timeZoneFromBrowser(sent: unknown): string | undefined {
  const parsed = sentSchema.safeParse(sent);
  return parsed.success ? (realTimeZone(parsed.data.timeZone) ?? undefined) : undefined;
}

/**
 * Whether LinkTrack's clock for an artist takes over the zone of the device
 * they use now. The artist never sees a zone, so a change must never move a
 * release: the clock stays while a release day waits, such as during a tour.
 * A browser that hides where it is says UTC, which tells nothing.
 */
export function followsDevice(input: {
  current: string;
  device: string;
  /** A track is set ahead for a release day. */
  releaseWaits: boolean;
}): boolean {
  const { current, device, releaseWaits } = input;
  return device !== current && device !== UNKNOWN_TIME_ZONE && !releaseWaits;
}
