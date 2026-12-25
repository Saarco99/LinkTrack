import { contactLimits } from "./contact-options";
import { normalizeSingleLineText, normalizeSoundCloudUrl } from "./normalize";

/** What a SoundCloud profile link shows about its owner, to confirm the right person. */
export interface SoundCloudProfile {
  /** The display name the person chose on SoundCloud. */
  name: string;
  /** Their profile picture, or null when they kept SoundCloud's default one. */
  avatarUrl: string | null;
  /** The canonical profile URL, as stored on a contact. */
  profileUrl: string;
}

/** The fields of SoundCloud's oEmbed answer this module reads. */
export interface ProfileOEmbed {
  html: string;
  author_name?: string | null;
  author_url?: string | null;
  thumbnail_url?: string | null;
}

export type OEmbedResource = "track" | "playlist" | "user";

/**
 * What the oEmbed widget plays: its iframe src carries the API URL of the
 * resource (`api.soundcloud.com/users/<id>` for a profile, checked
 * 2026-12-16, PROJECT_CONTEXT §3.1).
 */
export function oEmbedResource(html: string): OEmbedResource | null {
  const src = /\bsrc="([^"]+)"/.exec(html)?.[1];
  if (!src) return null;
  let apiUrl: string | null;
  try {
    apiUrl = new URL(src.replaceAll("&amp;", "&")).searchParams.get("url");
  } catch {
    return null;
  }
  const kind = apiUrl
    ? /^https:\/\/api\.soundcloud\.com\/(users|tracks|playlists)\/\d+(?:$|[/?#])/.exec(apiUrl)?.[1]
    : undefined;
  if (kind === "users") return "user";
  if (kind === "tracks") return "track";
  if (kind === "playlists") return "playlist";
  return null;
}

// Pictures people uploaded live under /avatars-…; SoundCloud's placeholder
// for everyone else lives under /images/default_avatar…, and showing it would
// suggest a picture was found.
const AVATAR_PATH =
  /^\/avatars-[A-Za-z0-9_-]{1,100}-(?:large|t\d+x\d+|crop|original|small|badge|tiny|mini)\.(jpg|png)$/;
const MAX_AVATAR_URL_LENGTH = 300;

/**
 * A SoundCloud profile picture in its stored form: https on sndcdn.com only,
 * in the 100×100 "large" size, which is plenty for a contact list and much
 * lighter than the 500×500 one oEmbed hands out. Null for anything else,
 * so a forged form value can never point the app at another host.
 */
export function soundCloudAvatarUrl(input: string | null | undefined): string | null {
  if (!input || input.length > MAX_AVATAR_URL_LENGTH) return null;
  const url = URL.parse(input.trim());
  if (url === null || url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "" || url.port !== "") return null;
  if (!/^(?:[a-z0-9-]+\.)*sndcdn\.com$/.test(url.hostname)) return null;
  const match = AVATAR_PATH.exec(url.pathname);
  if (!match) return null;
  const extension = match[1];
  const path = url.pathname.replace(/-[a-z0-9]+\.(?:jpg|png)$/, `-large.${extension}`);
  return `https://${url.hostname}${path}`;
}

/**
 * The profile behind an oEmbed answer, or null when the link is not a
 * profile (a track or a playlist names its uploader, who may be someone else).
 */
export function profileFromOEmbed(
  oembed: ProfileOEmbed,
  requestedUrl: string,
): SoundCloudProfile | null {
  if (oEmbedResource(oembed.html) !== "user") return null;
  const name = normalizeSingleLineText(oembed.author_name ?? "")
    .slice(0, contactLimits.name)
    .trim();
  if (name === "") return null;
  const canonical = oembed.author_url ? normalizeSoundCloudUrl(oembed.author_url) : null;
  return {
    name,
    avatarUrl: soundCloudAvatarUrl(oembed.thumbnail_url),
    profileUrl: canonical?.ok ? canonical.value : requestedUrl,
  };
}
