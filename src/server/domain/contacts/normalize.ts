import { z } from "zod";
import { countryCodes } from "./countries";

/*
 * The normalized email and SoundCloud URL are the contact de-duplication keys
 * (`email_normalized`, `soundcloud_url_normalized`), and every normalized
 * identifier is what the suppression blind index is computed over. Two
 * spellings of one address must give one key, or an opt-out recorded under one
 * spelling would miss the other. A change to these rules therefore needs a
 * migration that recomputes the stored keys and suppression indexes.
 */

export type Normalized<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };

function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

function fail<E extends string>(error: E): { ok: false; error: E } {
  return { ok: false, error };
}

/** Name-like text: one line, single spaces, no control characters. */
export function normalizeSingleLineText(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[^\P{Cc}\s]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** Notes-like text: keeps line breaks and tabs, drops other control characters. */
export function normalizeMultilineText(value: string): string {
  return value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .trim();
}

export type EmailError = "invalid_email" | "too_long";

// RFC 5321 limits: 64 octets for the local part, 254 for an address in a path.
const MAX_EMAIL_LENGTH = 254;
const MAX_EMAIL_LOCAL_PART_LENGTH = 64;

/**
 * Returns the address as written (for delivery) and its de-duplication key.
 *
 * Only the case is folded. Gmail ignores dots and `+tags` in the local part,
 * but most providers do not: there `dj.nova@` and `djnova@` can be two people,
 * and `promos+label@` may be routed somewhere else on purpose. Folding them
 * would merge different contacts and apply one person's opt-out to someone
 * else. Case is safe to fold, because mainstream providers ignore it, and the
 * address keeps its original spelling for delivery.
 */
export function normalizeEmail(
  input: string,
): Normalized<{ address: string; normalized: string }, EmailError> {
  let address = input.normalize("NFC").trim();
  // Address books and web pages hand out `Name <address>` and mailto: links.
  const bracketed = /^[^<>]*<([^<>]*)>$/.exec(address);
  if (bracketed) address = (bracketed[1] ?? "").trim();
  if (/^mailto:/i.test(address)) {
    address = (address.slice("mailto:".length).split("?")[0] ?? "").trim();
  }
  if (address.length > MAX_EMAIL_LENGTH) return fail("too_long");
  if (!z.regexes.email.test(address) || address.indexOf("@") > MAX_EMAIL_LOCAL_PART_LENGTH) {
    return fail("invalid_email");
  }
  return ok({ address, normalized: address.toLowerCase() });
}

/** Accepts `host/path` as well as full http(s) URLs; nothing with credentials or a port. */
function parseWebUrl(input: string): URL | null {
  if (input === "" || /\s/u.test(input)) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`;
  const url = URL.parse(candidate);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  if (url.username !== "" || url.password !== "" || url.port !== "") return null;
  return url;
}

function pathSegments(url: URL): string[] {
  return url.pathname.split("/").filter((segment) => segment !== "");
}

export type SoundCloudUrlError =
  "invalid_url" | "invalid_host" | "short_link" | "not_a_profile" | "invalid_username";

const SOUNDCLOUD_HOSTS: ReadonlySet<string> = new Set([
  "soundcloud.com",
  "www.soundcloud.com",
  "m.soundcloud.com",
]);
// The SoundCloud apps share on.soundcloud.com short links. Only an HTTP request
// reveals the profile behind one, and domain code does no I/O, so the caller
// gets a distinct code and can resolve the link or ask for the full URL.
const SOUNDCLOUD_SHORT_LINK_HOST = "on.soundcloud.com";
// Tabs of a profile page: a URL copied while on one still names the profile.
const SOUNDCLOUD_PROFILE_TABS: ReadonlySet<string> = new Set([
  "tracks",
  "popular-tracks",
  "albums",
  "sets",
  "reposts",
  "likes",
  "followers",
  "following",
]);
// SoundCloud pages that sit where a profile name would. SoundCloud does not
// publish the list, so this covers the common ones only.
const SOUNDCLOUD_RESERVED_PATHS: ReadonlySet<string> = new Set([
  "charts",
  "discover",
  "feed",
  "logout",
  "messages",
  "mobile",
  "notifications",
  "pages",
  "pro",
  "search",
  "settings",
  "signin",
  "stations",
  "stream",
  "tags",
  "terms-of-use",
  "upload",
  "you",
]);
// Profile URLs ("permalinks") use lowercase letters, digits, "_" and "-".
const SOUNDCLOUD_PERMALINK = /^[a-z0-9_-]{1,100}$/;

/**
 * Canonical form: `https://soundcloud.com/<permalink>`, lowercase, without the
 * `www.`/`m.` host, query string, fragment or trailing slash.
 *
 * Track, set and secret-link URLs are refused rather than cut back to their
 * first segment. They name the uploader, which can be a label or a repost
 * channel instead of this contact, and a secret link carries a confidential
 * token that must never be stored in a contact record.
 */
export function normalizeSoundCloudUrl(input: string): Normalized<string, SoundCloudUrlError> {
  const trimmed = input.trim();
  // Spreadsheets often hold just the permalink, which maps to exactly one URL.
  const bare = /^@?([A-Za-z0-9_-]+)$/.exec(trimmed);
  if (bare) return soundCloudProfile(bare[1] ?? "");

  const url = parseWebUrl(trimmed);
  if (url === null) return fail("invalid_url");
  if (url.hostname === SOUNDCLOUD_SHORT_LINK_HOST) return fail("short_link");
  if (!SOUNDCLOUD_HOSTS.has(url.hostname)) return fail("invalid_host");

  const [name, tab, ...rest] = pathSegments(url);
  if (
    name === undefined ||
    rest.length > 0 ||
    (tab !== undefined && !SOUNDCLOUD_PROFILE_TABS.has(tab.toLowerCase()))
  ) {
    return fail("not_a_profile");
  }
  return soundCloudProfile(name);
}

function soundCloudProfile(name: string): Normalized<string, SoundCloudUrlError> {
  const permalink = name.toLowerCase();
  if (!SOUNDCLOUD_PERMALINK.test(permalink)) return fail("invalid_username");
  if (SOUNDCLOUD_RESERVED_PATHS.has(permalink)) return fail("not_a_profile");
  return ok(`https://soundcloud.com/${permalink}`);
}

export type TrackstackInboxError =
  "invalid_url" | "invalid_host" | "not_an_inbox" | "invalid_handle";

// Inbox link formats (trackstack.app/help/inbox/sharing-your-link, read
// 2026-12-15): `https://<handle>.tstack.link`, `tstack.link/<handle>` (opens the
// submission form) and `tstack.app/<handle>/send` or `/embed/send`. Shared
// tracks and playlists live under `tstack.link/t/…` and `tstack.link/p/…`.
const TRACKSTACK_LINK_HOST = "tstack.link";
const TRACKSTACK_APP_HOST = "tstack.app";
const TRACKSTACK_APP_INBOX_SUFFIXES: ReadonlySet<string> = new Set(["", "send", "embed/send"]);
const TRACKSTACK_RESERVED_HANDLES: ReadonlySet<string> = new Set(["t", "p"]);
// Trackstack does not document handle rules. Every handle also works as a
// subdomain, so it must fit in one DNS label; "_" is allowed in case the path
// form accepts it.
const TRACKSTACK_HANDLE = /^[a-z0-9_-]{1,63}$/;

/**
 * Canonical form: `https://tstack.link/<handle>`, the link that opens the
 * submission form directly, which is what the assisted queue needs.
 */
export function normalizeTrackstackInboxUrl(
  input: string,
): Normalized<string, TrackstackInboxError> {
  const url = parseWebUrl(input.trim());
  if (url === null) return fail("invalid_url");
  const host = url.hostname.replace(/^www\./, "");
  const segments = pathSegments(url);

  let handle: string | undefined;
  if (host === TRACKSTACK_LINK_HOST) {
    if (segments.length !== 1) return fail("not_an_inbox");
    handle = segments[0];
  } else if (host.endsWith(`.${TRACKSTACK_LINK_HOST}`)) {
    if (segments.length > 0) return fail("not_an_inbox");
    handle = host.slice(0, -`.${TRACKSTACK_LINK_HOST}`.length);
  } else if (host === TRACKSTACK_APP_HOST) {
    const [first, ...rest] = segments;
    if (first === undefined || !TRACKSTACK_APP_INBOX_SUFFIXES.has(rest.join("/").toLowerCase())) {
      return fail("not_an_inbox");
    }
    handle = first;
  } else {
    return fail("invalid_host");
  }

  const lower = (handle ?? "").toLowerCase();
  if (!TRACKSTACK_HANDLE.test(lower)) return fail("invalid_handle");
  if (TRACKSTACK_RESERVED_HANDLES.has(lower)) return fail("not_an_inbox");
  return ok(`https://${TRACKSTACK_LINK_HOST}/${lower}`);
}

export type InstagramHandleError =
  "invalid_url" | "invalid_host" | "not_a_profile" | "invalid_handle";

const INSTAGRAM_HOSTS: ReadonlySet<string> = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
]);
// Instagram pages that sit where a username would (posts, reels, stories…).
const INSTAGRAM_RESERVED_PATHS: ReadonlySet<string> = new Set([
  "about",
  "accounts",
  "developer",
  "direct",
  "explore",
  "legal",
  "p",
  "reel",
  "reels",
  "stories",
  "tv",
]);
// Letters, digits, "." and "_", at most 30 characters. Instagram has further
// rules about periods that it does not document precisely; they are left out
// so that no real handle is refused.
const INSTAGRAM_HANDLE = /^[a-z0-9._]{1,30}$/;

/** Canonical form: the lowercase username without `@`. */
export function normalizeInstagramHandle(input: string): Normalized<string, InstagramHandleError> {
  const trimmed = input.trim();
  // Handles may contain periods, so "nova.lights" is a handle, not a host.
  // Only input with a slash, or a bare Instagram host, is read as a URL.
  if (!trimmed.includes("/") && !INSTAGRAM_HOSTS.has(trimmed.toLowerCase())) {
    return instagramHandle(trimmed.replace(/^@/, ""));
  }
  const url = parseWebUrl(trimmed);
  if (url === null) return fail("invalid_url");
  if (!INSTAGRAM_HOSTS.has(url.hostname)) return fail("invalid_host");
  const segments = pathSegments(url);
  if (segments.length !== 1) return fail("not_a_profile");
  return instagramHandle(segments[0] ?? "");
}

function instagramHandle(name: string): Normalized<string, InstagramHandleError> {
  const handle = name.toLowerCase();
  if (!INSTAGRAM_HANDLE.test(handle)) return fail("invalid_handle");
  if (INSTAGRAM_RESERVED_PATHS.has(handle)) return fail("not_a_profile");
  return ok(handle);
}

/**
 * A WhatsApp number as contacts keep it: E.164. Reading what someone typed is
 * `normalizeWhatsAppNumber` (whatsapp-number.ts); this only checks the form.
 */
export function storedWhatsAppNumber(value: string): Normalized<string, "invalid_phone"> {
  return /^\+[1-9]\d{6,14}$/.test(value) ? ok(value) : fail("invalid_phone");
}

/**
 * What two spellings of one number have in common, for opt-outs and duplicates.
 * Brazil put a 9 before its mobile numbers, and WhatsApp still shows accounts
 * from before that without it. The number itself stays as the artist got it,
 * because the chat link may need that spelling.
 */
export function whatsAppMatchKey(stored: string): string {
  return stored.replace(/^(\+55\d{2})([6-9]\d{7})$/, "$19$2");
}

/**
 * What a search for part of a number looks for in stored ones: digits only,
 * without the 0 people dial at home. Null when the search is no number.
 */
export function numberSearchDigits(query: string): string | null {
  if (!/^[+\d\s()./-]+$/.test(query)) return null;
  const digits = query
    .replace("(0)", "")
    .replace(/\D/g, "")
    .replace(/^0+/, "")
    // Mexico's old 1, which stored numbers leave out.
    .replace(/^521(\d{10})$/, "52$1");
  return digits.length >= 4 ? digits : null;
}

/**
 * ISO 3166-1 alpha-2, uppercase (the database checks `^[A-Z]{2}$`). "UK" is
 * accepted for GB because that is how most people write it.
 */
export function normalizeCountry(input: string): Normalized<string, "invalid_country"> {
  const code = input.trim().toUpperCase();
  const canonical = code === "UK" ? "GB" : code;
  return countryCodes.has(canonical) ? ok(canonical) : fail("invalid_country");
}

/**
 * An IANA zone in `Area/Location` form (or `UTC`), returned in the runtime's
 * canonical spelling, so "europe/berlin" and "US/Eastern" become
 * "Europe/Berlin" and "America/New_York".
 *
 * Abbreviations and offsets are refused even where `Intl` accepts them. "EST"
 * resolves to America/Panama and "+01:00" is fixed, so neither follows daylight
 * saving time, and emails scheduled in the recipient's timezone would land an
 * hour off for half of the year.
 */
export function normalizeTimezone(input: string): Normalized<string, "invalid_timezone"> {
  const name = input.trim();
  if (!/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/.test(name) && name.toUpperCase() !== "UTC") {
    return fail("invalid_timezone");
  }
  try {
    return ok(new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone);
  } catch {
    return fail("invalid_timezone");
  }
}

export type LabelListError = "too_many" | "too_long";

/** Splits one text cell or input into tags or genres. */
export function splitLabelList(value: string): string[] {
  return value.split(/[,;|\n]/);
}

/**
 * Tags and genres are trimmed, de-duplicated and lowercased, in first-seen
 * order. Lowercase is the stored form, not just the comparison: tag filters use
 * Postgres array containment, which is case-sensitive, so "Techno" and "techno"
 * would otherwise be two tags and a filter on one would miss the other.
 */
export function normalizeLabels(
  values: readonly string[],
  limits: { maxItems: number; maxLength: number },
): Normalized<string[], LabelListError> {
  const labels = new Set<string>();
  for (const value of values) {
    const label = normalizeSingleLineText(value).toLowerCase();
    if (label === "") continue;
    if (label.length > limits.maxLength) return fail("too_long");
    labels.add(label);
  }
  if (labels.size > limits.maxItems) return fail("too_many");
  return ok([...labels]);
}
