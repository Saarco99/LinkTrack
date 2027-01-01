/*
 * The name in the address of an artist page, linktrack.app/@name (ADR-0010).
 * Only these few characters: an address has to be typed from a flyer, and
 * letters of other alphabets that look like Latin ones would let somebody
 * pose as another artist.
 */

export const ADDRESS_MIN = 3;
export const ADDRESS_MAX = 30;

/** After a change, the old address leads to the new one, and nobody else can take it. */
export const ADDRESS_HELD_DAYS = 90;

/** The address of now and the ones still held. Otherwise one person could keep hundreds of names. */
export const ADDRESSES_A_PAGE = 5;

export type AddressProblem = "required" | "length" | "characters" | "edges" | "refused";
export type ReadAddress = { ok: true; address: string } | { ok: false; error: AddressProblem };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Every first part of a path of the app, with the words below. A test compares it with the folders. */
const PAGES_OF_THE_APP = [
  "admin",
  "api",
  "artist-background",
  "artist-logo",
  "artist-page",
  "artist-picture",
  "campaigns",
  "contacts",
  "dashboard",
  "email-verified",
  "features",
  "find-who-leaked-a-track",
  "forgot-password",
  "guide",
  "help",
  "icons",
  "join",
  "launch",
  "leaks",
  "no-workspace",
  "notifications",
  "plans",
  "pool",
  "pool-email",
  "privacy",
  "refunds",
  "reset-password",
  "sample-data",
  "see-who-listened",
  "send-tracks-to-djs",
  "sent",
  "settings",
  "sign-in",
  "sign-up",
  "terms",
  "theme.css",
  "tracks",
  "two-factor",
];

/** Names that would look like a page of LinkTrack itself. */
const SOUNDS_LIKE_US = [
  "about",
  "abuse",
  "account",
  "app",
  "artist",
  "billing",
  "blog",
  "contact",
  "copyright",
  "dmca",
  "download",
  "explore",
  "favicon",
  "home",
  "info",
  "inbox",
  "legal",
  "login",
  "logout",
  "mail",
  "noreply",
  "null",
  "official",
  "payment",
  "postmaster",
  "pricing",
  "register",
  "report",
  "robots.txt",
  "search",
  "sitemap.xml",
  "static",
  "status",
  "system",
  "team",
  "undefined",
  "verified",
  "webmaster",
  "www",
];

/** Refused as a part of a name too, as in "nova.support". */
const STAFF = [
  "admin",
  "administrator",
  "billing",
  "helpdesk",
  "moderator",
  "root",
  "security",
  "staff",
  "support",
];

const LOOKS_LIKE: Record<string, string> = {
  "0": "o",
  "1": "l",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "8": "b",
  i: "l",
};

/** The name as a hurried reader sees it: "L1nk-Track" and "linktrack" are the same. */
function atAGlance(name: string): string {
  return name
    .replace(/[._-]/g, "")
    .replace(/[0134578i]/g, (letter) => LOOKS_LIKE[letter] ?? letter)
    .replaceAll("rn", "m")
    .replaceAll("vv", "w");
}

const REFUSED = new Set([...PAGES_OF_THE_APP, ...SOUNDS_LIKE_US, ...STAFF].map(atAGlance));
const STAFF_WORDS = new Set(STAFF.map(atAGlance));
const BRAND = ["linktrac", "linktrak"].map(atAGlance);

/** What is wrong with a name in its final form, or null. */
export function addressProblem(address: string): AddressProblem | null {
  if (address === "") return "required";
  if (!/^[a-z0-9._-]*$/.test(address)) return "characters";
  if (address.length < ADDRESS_MIN || address.length > ADDRESS_MAX) return "length";
  // A dot or a dash at the end gets lost when a chat app makes a link of it.
  if (!/^[a-z0-9].*[a-z0-9]$/.test(address)) return "edges";
  // Next.js reads this ending as its own and leaves it out, which names another page.
  if (address.endsWith(".rsc")) return "refused";
  const seen = atAGlance(address);
  if (REFUSED.has(seen) || BRAND.some((brand) => seen.includes(brand))) return "refused";
  if (address.split(/[._-]/).some((word) => STAFF_WORDS.has(atAGlance(word)))) return "refused";
  return null;
}

/** What somebody typed or pasted, also the whole address. */
export function readAddress(typed: string): ReadAddress {
  const address = typed
    .trim()
    .toLowerCase()
    .replace(/^(?:https?:\/\/)?(?:[^/@\s]+\/)?@/, "")
    .replace(/\/$/, "");
  const error = addressProblem(address);
  return error === null ? { ok: true, address } : { ok: false, error };
}

/** The day before which an address must have been replaced to be free again. */
export const heldSince = (now: Date): Date => new Date(now.getTime() - ADDRESS_HELD_DAYS * DAY_MS);

/** Whether an address that was replaced then still belongs to its page. */
export const stillLeadsOn = (replacedAt: Date, now: Date): boolean => replacedAt > heldSince(now);
