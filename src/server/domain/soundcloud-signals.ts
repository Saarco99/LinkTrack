import { normalizeSoundCloudUrl } from "./contacts/normalize";

/*
 * "On SoundCloud": which of the artist's own contacts follow them, or liked,
 * reposted or commented on a track that is in LinkTrack. These are SoundCloud's
 * facts, not LinkTrack's: they never count as opens, plays or replies, and
 * never suggest a send. SoundCloud's API terms shape the rest: results live no
 * longer than the sign-in session that asked for them, people who are not
 * contacts are dropped, and nothing here may be given to an AI
 * (docs/PROJECT_CONTEXT.md §3.1).
 */

export const SOUNDCLOUD_SIGNAL_KINDS = ["follows", "liked", "reposted", "commented"] as const;
export type SoundCloudSignalKind = (typeof SOUNDCLOUD_SIGNAL_KINDS)[number];
export type SoundCloudTrackSignalKind = Exclude<SoundCloudSignalKind, "follows">;

export const SOUNDCLOUD_CHECK_STATES = ["queued", "running", "done", "failed"] as const;
export type SoundCloudCheckState = (typeof SOUNDCLOUD_CHECK_STATES)[number];

/**
 * Why a check stopped early. With state `done`, what was read until then is
 * shown as incomplete.
 * `refused`: SoundCloud did not accept the request itself.
 * `too_long`: the lists are longer than one check reads.
 */
export const SOUNDCLOUD_CHECK_PROBLEMS = [
  "rate_limited",
  "unreachable",
  "refused",
  "too_long",
] as const;
export type SoundCloudCheckProblem = (typeof SOUNDCLOUD_CHECK_PROBLEMS)[number];

/** `gone`: SoundCloud no longer finds it. `not_yours`: another account uploaded it. */
export const SOUNDCLOUD_TRACK_STATES = ["ok", "gone", "not_yours"] as const;
export type SoundCloudTrackState = (typeof SOUNDCLOUD_TRACK_STATES)[number];

/** Results go at sign-out; this is the limit for a session that stays open. */
export const RESULTS_LIFETIME_MS = 12 * 60 * 60 * 1000;
const CHECK_COOLDOWN_MS = 15 * 60 * 1000;

export interface SoundCloudPerson {
  permalink_url?: string | null;
}

/** The contacts among these people, by their stored profile link. Everyone else is dropped. */
export function contactsBehind(
  people: readonly SoundCloudPerson[],
  contactIdByProfile: ReadonlyMap<string, string>,
): string[] {
  const found = new Set<string>();
  for (const person of people) {
    if (!person.permalink_url) continue;
    const profile = normalizeSoundCloudUrl(person.permalink_url);
    const contactId = profile.ok ? contactIdByProfile.get(profile.value) : undefined;
    if (contactId !== undefined) found.add(contactId);
  }
  return [...found];
}

/** The number in `soundcloud:tracks:123`, which is how LinkTrack stores a track's id. */
export function soundCloudIdOf(
  urn: string | null | undefined,
  kind: "tracks" | "users",
): string | null {
  const match = /^soundcloud:(tracks|users):(\d{1,20})$/.exec(urn ?? "");
  return match?.[1] === kind ? (match[2] ?? null) : null;
}

/**
 * The `s-…` token of a private track link, so the API can be asked for that
 * track. It goes only to SoundCloud, which issued it.
 */
export function secretTokenOf(trackUrl: string): string | null {
  const url = URL.parse(trackUrl);
  if (url === null || !/^(www\.|m\.)?soundcloud\.com$/.test(url.hostname)) return null;
  const secret = url.pathname.split("/").filter(Boolean)[2];
  return secret !== undefined && /^s-[A-Za-z0-9]{1,100}$/.test(secret) ? secret : null;
}

const PUBLIC_TRACK_PATH = /^\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/;

/**
 * Where the SoundCloud credit links to. SoundCloud asks for the track itself,
 * or for a private track the creator's profile; a secret link is never kept.
 */
export function sourceOfTrack(
  track: { sharing?: string | null; permalink_url?: string | null },
  uploaderProfile: string,
): string {
  if (track.sharing !== "public") return uploaderProfile;
  const url = URL.parse(track.permalink_url ?? "");
  if (url?.hostname !== "soundcloud.com" || !PUBLIC_TRACK_PATH.test(url.pathname)) {
    return uploaderProfile;
  }
  return `https://soundcloud.com${url.pathname}`;
}

export interface SoundCloudTrackCounts {
  favoritings_count?: number | null;
  reposts_count?: number | null;
  comment_count?: number | null;
}

/**
 * The lists worth a request: not those SoundCloud says are empty. Likes come
 * last, because listing likes has the smallest daily budget.
 */
export function listsToRead(counts: SoundCloudTrackCounts): SoundCloudTrackSignalKind[] {
  const sizes = [
    ["reposted", counts.reposts_count],
    ["commented", counts.comment_count],
    ["liked", counts.favoritings_count],
  ] as const;
  return sizes.filter(([, size]) => size !== 0).map(([kind]) => kind);
}

/** "N others", or null when SoundCloud gave no total. */
export function othersCount(total: number | null, contacts: number): number | null {
  return total === null ? null : Math.max(0, total - contacts);
}

// About 100 requests a minute are allowed for the whole instance; one a second
// leaves room for the sign-ins that happen meanwhile.
const REQUEST_GAP_MS = 1000;
/** Longer than this, the check ends and the artist tries again later. */
const LONGEST_WAIT_MS = 60_000;

export function pauseBeforeNextRequest(last: Date | null, now: Date): number {
  if (last === null) return 0;
  return Math.max(0, REQUEST_GAP_MS - (now.getTime() - last.getTime()));
}

/** How long a 429 asks to wait, or null when that is too long to sit out. */
export function pauseAfterRateLimit(headers: Headers, now: Date): number | null {
  const retryAfter = headers.get("Retry-After");
  const reset = headers.get("X-Ratelimit-Reset");
  const wait =
    retryAfter !== null
      ? Number(retryAfter) * 1000
      : reset !== null
        ? Number(reset) * 1000 - now.getTime()
        : Number.NaN;
  if (!Number.isFinite(wait) || wait > LONGEST_WAIT_MS) return null;
  return Math.max(REQUEST_GAP_MS, wait);
}

/** When "Check now" works again, or null when it works already. */
export function checkAllowedAt(lastRequestedAt: Date | null, now: Date): Date | null {
  if (lastRequestedAt === null) return null;
  const at = new Date(lastRequestedAt.getTime() + CHECK_COOLDOWN_MS);
  return at > now ? at : null;
}
