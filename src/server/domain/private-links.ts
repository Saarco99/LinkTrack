import { isAudioFileName } from "./track-assets";

/**
 * LinkTrack's pages for one person: a listening page, a catalog, a report, an
 * invitation. Their token is 16 random bytes (server/crypto/tokens.ts), so its
 * last letter is one of four. A name of 22 letters rarely ends in one of them.
 * What follows the token, such as the full stop of a sentence, hides nothing.
 */
const PAGE_FOR_ONE = /(?:^|\/)(?:l|c|r|join)\/[A-Za-z0-9_-]{21}[AQgw](?![A-Za-z0-9_-])/;
/** Sites with a name in the same place, of a channel, an artist or something to buy. */
const SAME_PATHS = ["youtube.com", "patreon.com", "gumroad.com"];
const SOUNDCLOUD_SECRET = /^s-[A-Za-z0-9]/;

const hostOf = (url: URL): string => url.hostname.replace(/\.$/, "");

function isHost(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The names between the slashes, as the server of the link reads them. */
const namesIn = (path: string): string[] => path.split("/").filter(Boolean).map(decoded);

/** The secret comes last, after the name of an artist and of a track or set. */
function hasSecret(path: string): boolean {
  const names = namesIn(path);
  const named = names[1] === "sets" ? 3 : 2;
  return names.slice(named).some((name) => SOUNDCLOUD_SECRET.test(name));
}

const opensOnSoundCloud = (url: URL): boolean =>
  hasSecret(url.pathname) ||
  // The set that a track was opened in.
  hasSecret(url.searchParams.get("in") ?? "") ||
  // By itself, or in the address that the player gets.
  [...url.searchParams].flat().some((text) => text.includes("secret_token"));

/** A file, or a folder with one of its files open. */
const opensAudio = (url: URL): boolean =>
  [namesIn(url.pathname).at(-1), url.searchParams.get("preview")].some((name) =>
    isAudioFileName(name ?? ""),
  );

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
  // SoundCloud's player, Google and Instagram have the address of a link in their own.
  if ([...url.searchParams.values()].some(isPrivateLink)) return true;
  const host = hostOf(url);
  if (isDropbox(host)) return opensAudio(url);
  if (isHost(host, "soundcloud.com")) return opensOnSoundCloud(url);
  return (
    PAGE_FOR_ONE.test(namesIn(url.pathname).join("/")) &&
    !SAME_PATHS.some((domain) => isHost(host, domain))
  );
}

/** An address in a text, also as people type it: without https. */
const ADDRESS = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"']+/gi;

/** Whether such a link stands in a text, where everybody can copy it. */
export const hasPrivateLink = (text: string): boolean =>
  (text.match(ADDRESS) ?? []).some((address) =>
    isPrivateLink(/^https?:/i.test(address) ? address : `https://${address}`),
  );

/**
 * Every link that is private or could hide such a one: a short SoundCloud link,
 * and everything on Dropbox.
 */
export function mayBePrivate(value: string): boolean {
  if (isPrivateLink(value)) return true;
  if (!URL.canParse(value)) return false;
  const host = hostOf(new URL(value));
  return isDropbox(host) || host === "on.soundcloud.com";
}
