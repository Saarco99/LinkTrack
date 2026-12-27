import { z } from "zod";
import { normalizeTimezone } from "./contacts/normalize";
import { releaseIsDue } from "./release-day";

/**
 * `workspace.timezone` starts as this, and it means the artist has not chosen
 * a zone yet. Someone who does pick UTC is treated the same, which only shows
 * them the suggestion again.
 */
export const UNCHOSEN_TIME_ZONE = "UTC";

/** A real IANA zone in this server's spelling; "EST" and "+02:00" are refused. */
const timeZoneSchema = z
  .string({ error: "required" })
  .max(100, { error: "invalidChoice" })
  .transform((value, ctx) => {
    const zone = normalizeTimezone(value);
    if (zone.ok) return zone.value;
    ctx.addIssue({ code: "custom", message: "invalidChoice" });
    return z.NEVER;
  });

/** The time zone form in Profile. */
export const timeZoneInputSchema = z.object({ timeZone: timeZoneSchema });

/**
 * The zone a browser sent along with a sign-up, or undefined when it sent
 * none or nonsense. An account is never refused over it: it then starts
 * without a chosen zone.
 */
export function timeZoneFromSignUp(sent: unknown): string | undefined {
  const parsed = timeZoneInputSchema.safeParse(sent);
  return parsed.success ? parsed.data.timeZone : undefined;
}

/** The device's zone, when the artist has not chosen one and it says something new. */
export function suggestedTimeZone(current: string, device: string | null): string | null {
  if (current !== UNCHOSEN_TIME_ZONE || !device) return null;
  const zone = timeZoneFromSignUp({ timeZone: device });
  return zone && zone !== UNCHOSEN_TIME_ZONE ? zone : null;
}

/**
 * The tracks a change of zone would put out: set ahead for a day that has
 * begun in the new zone and not yet in the one in use.
 */
export function tracksPutOutByZone<Track extends Parameters<typeof releaseIsDue>[0]>(
  tracks: readonly Track[],
  zones: { current: string; next: string },
  now: Date,
): Track[] {
  return tracks.filter(
    (track) => releaseIsDue(track, zones.next, now) && !releaseIsDue(track, zones.current, now),
  );
}

/** What the artist said yes to: these tracks, in this zone. */
export interface TimeZoneAnswer {
  timeZone: string;
  trackIds: readonly string[];
}

/**
 * Whether the answer covers the change. One about another zone does not, nor
 * one given before the day of a further track began.
 */
export function answerCovers(
  answer: TimeZoneAnswer | null,
  timeZone: string,
  tracks: readonly { trackId: string }[],
): boolean {
  if (tracks.length === 0) return true;
  if (answer?.timeZone !== timeZone) return false;
  return tracks.every((track) => answer.trackIds.includes(track.trackId));
}

export interface TimeZoneChoices {
  /** Zones outside every area: UTC, and a stored one the server no longer lists. */
  plain: { value: string; label: string }[];
  /** "Europe" with "Berlin", "Dublin" and so on, as people look for their city. */
  areas: { label: string; options: { value: string; label: string }[] }[];
}

/**
 * Zones that Node still lists under a former name of the city, with the name
 * people know. For labels only: the listed name is what gets stored.
 */
const TODAYS_NAMES: Readonly<Record<string, string>> = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Coral_Harbour": "America/Atikokan",
  "America/Godthab": "America/Nuuk",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

/** Every zone in `zones` by area, with `current` always among them. */
export function timeZoneChoices(zones: readonly string[], current: string): TimeZoneChoices {
  const areas = new Map<string, { value: string; label: string }[]>();
  for (const zone of [...zones].sort()) {
    const [area, ...place] = timeZoneLabel(zone).split("/");
    if (!area || place.length === 0) continue;
    const options = areas.get(area) ?? [];
    // "America/Argentina/Salta" reads "Salta, Argentina".
    options.push({ value: zone, label: place.reverse().join(", ") });
    areas.set(area, options);
  }
  for (const options of areas.values()) {
    options.sort((a, b) => a.label.localeCompare(b.label, "en"));
  }
  const listed = current === UNCHOSEN_TIME_ZONE || zones.includes(current);
  return {
    plain: [UNCHOSEN_TIME_ZONE, ...(listed ? [] : [current])].map((zone) => ({
      value: zone,
      label: timeZoneLabel(zone),
    })),
    areas: [...areas].map(([label, options]) => ({ label, options })),
  };
}

/** "America/New_York" as people read it, with the city's name of today. */
export function timeZoneLabel(timeZone: string): string {
  return (TODAYS_NAMES[timeZone] ?? timeZone).replaceAll("_", " ");
}
