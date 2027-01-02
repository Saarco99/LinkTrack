import { isAudioFileName } from "./track-assets";

/**
 * LinkTrack's pages for one person: a listening page, a catalog, a report, an
 * invitation. Their token is 16 random bytes (server/crypto/tokens.ts), so its
 * last letter is one of four. A name of 22 letters rarely ends in one of them.
 */
const PAGE_FOR_ONE = /^\/(?:l|c|r|join)\/[A-Za-z0-9_-]{21}[AQgw](?:\/|$)/;
/** Sites with a name in the same place, of a channel, an artist or something to buy. */
const SAME_PATHS = ["youtube.com", "patreon.com", "gumroad.com"];
const SOUNDCLOUD_SECRET = /^s-[A-Za-z0-9]+$/;

function isHost(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

/** The secret comes last, after the name of an artist and of a track or set. */
function hasSoundCloudSecret(url: URL): boolean {
  if (url.searchParams.has("secret_token")) return true;
  const segments = url.pathname.split("/").filter(Boolean);
  const named = segments[1] === "sets" ? 3 : 2;
  if (segments.slice(named).some((segment) => SOUNDCLOUD_SECRET.test(segment))) return true;
  // The address of SoundCloud's player has the one of the track in it.
  const played = url.searchParams.get("url");
  return played !== null && isPrivateLink(played);
}

function fileNameOf(url: URL): string {
  const last = url.pathname.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

const isDropbox = (host: string) =>
  isHost(host, "dropbox.com") || isHost(host, "dropboxusercontent.com");

/**
 * Whether a link opens something that was meant for a few people: a SoundCloud
 * link with its secret, an audio file on Dropbox, or one of LinkTrack's own
 * pages for one person. What cannot be told from the link is not in here.
 */
export function isPrivateLink(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (isDropbox(host)) return isAudioFileName(fileNameOf(url));
  if (isHost(host, "soundcloud.com")) return hasSoundCloudSecret(url);
  return PAGE_FOR_ONE.test(url.pathname) && !SAME_PATHS.some((domain) => isHost(host, domain));
}

/**
 * The same, and every link that could hide such a one: a short SoundCloud link,
 * and everything on Dropbox.
 */
export function mayBePrivate(value: string): boolean {
  if (isPrivateLink(value)) return true;
  if (!URL.canParse(value)) return false;
  const host = new URL(value).hostname.toLowerCase();
  return isDropbox(host) || host === "on.soundcloud.com";
}
