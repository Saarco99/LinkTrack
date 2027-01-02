export type TrackAssetKind = "soundcloud_secret" | "soundcloud_public" | "dropbox";
export type TrackAssetPurpose = "stream" | "download";

export type AssetLinkError =
  | "invalid_url"
  | "unsupported_link"
  | "soundcloud_short_link"
  | "soundcloud_not_a_track"
  | "dropbox_folder"
  | "dropbox_missing_rlkey"
  | "soundcloud_download"
  | "not_an_audio_file";

export interface ParsedAssetLink {
  kind: TrackAssetKind;
  /** The link LinkTrack stores (encrypted) and later plays from. */
  url: string;
  /** Safe to show in lists: never contains a secret token or rlkey. */
  display: string;
  /** Dropbox file name, used to check the file type. */
  fileName?: string;
}

export type AssetLinkResult =
  { ok: true; link: ParsedAssetLink } | { ok: false; error: AssetLinkError };

const SLUG = /^[A-Za-z0-9_-]+$/;
const SOUNDCLOUD_SECRET = /^s-[A-Za-z0-9]+$/;
const SOUNDCLOUD_HOSTS = new Set(["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"]);
const DROPBOX_HOSTS = new Set(["dropbox.com", "www.dropbox.com"]);
// First path segments that are SoundCloud pages, not artist profiles.
const SOUNDCLOUD_RESERVED = new Set([
  "discover",
  "stream",
  "you",
  "search",
  "upload",
  "charts",
  "messages",
  "settings",
  "pages",
  "people",
  "tags",
  "notifications",
]);
const AUDIO_EXTENSIONS = new Set([
  "wav",
  "mp3",
  "aif",
  "aiff",
  "flac",
  "m4a",
  "aac",
  "ogg",
  "opus",
]);

function fail(error: AssetLinkError): AssetLinkResult {
  return { ok: false, error };
}

function parseSoundCloud(url: URL): AssetLinkResult {
  const segments = url.pathname.split("/").filter(Boolean);
  const [user, track, secret] = segments;
  if (!user || !track || segments.length > 3 || SOUNDCLOUD_RESERVED.has(user.toLowerCase())) {
    return fail("soundcloud_not_a_track");
  }
  if (track === "sets" || !SLUG.test(user) || !SLUG.test(track)) {
    return fail("soundcloud_not_a_track");
  }
  if (secret !== undefined && !SOUNDCLOUD_SECRET.test(secret))
    return fail("soundcloud_not_a_track");

  // Share parameters (si, utm_*) only identify who shared the link; drop them.
  const path = secret ? `/${user}/${track}/${secret}` : `/${user}/${track}`;
  return {
    ok: true,
    link: {
      kind: secret ? "soundcloud_secret" : "soundcloud_public",
      url: `https://soundcloud.com${path}`,
      display: secret ? `soundcloud.com/${user}/${track}/s-•••••` : `soundcloud.com${path}`,
    },
  };
}

function parseDropbox(url: URL): AssetLinkResult {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[0] === "scl" && segments[1] === "fo") return fail("dropbox_folder");

  let fileSegment: string | undefined;
  if (segments[0] === "scl" && segments[1] === "fi" && segments.length === 4) {
    // New-style links only open with their rlkey (PROJECT_CONTEXT §3.4).
    if (!url.searchParams.get("rlkey")) return fail("dropbox_missing_rlkey");
    fileSegment = segments[3];
  } else if (segments[0] === "s" && segments.length === 3) {
    fileSegment = segments[2];
  }
  if (!fileSegment) return fail("unsupported_link");

  // Keep every parameter (rlkey, st, …) except dl, and ask for the file itself.
  const direct = new URL(`https://www.dropbox.com${url.pathname}`);
  for (const [key, value] of url.searchParams) {
    if (key !== "dl" && key !== "raw") direct.searchParams.append(key, value);
  }
  direct.searchParams.set("raw", "1");

  let fileName: string;
  try {
    fileName = decodeURIComponent(fileSegment);
  } catch {
    return fail("invalid_url");
  }
  return {
    ok: true,
    link: {
      kind: "dropbox",
      url: direct.toString(),
      display: `dropbox.com/…/${fileName}`,
      fileName,
    },
  };
}

/**
 * Accepts the links artists copy from SoundCloud and Dropbox, and nothing else.
 * Short links and embed URLs are refused rather than resolved, so saving a
 * track never follows a redirect to an unknown host.
 */
export function parseAssetLink(input: string): AssetLinkResult {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return fail("invalid_url");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return fail("invalid_url");
  if (url.username || url.password) return fail("invalid_url");

  const host = url.hostname.toLowerCase();
  if (host === "on.soundcloud.com") return fail("soundcloud_short_link");
  if (SOUNDCLOUD_HOSTS.has(host)) return parseSoundCloud(url);
  if (DROPBOX_HOSTS.has(host)) return parseDropbox(url);
  return fail("unsupported_link");
}

function extensionOf(fileName: string): string | undefined {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : undefined;
}

export function isAudioFileName(fileName: string): boolean {
  const extension = extensionOf(fileName);
  return extension !== undefined && AUDIO_EXTENSIONS.has(extension);
}

/**
 * SoundCloud links only stream. A Dropbox stream must look like an audio file;
 * a download may be anything (a stems archive, for example).
 */
export function checkAssetPurpose(
  link: ParsedAssetLink,
  purpose: TrackAssetPurpose,
): { ok: true } | { ok: false; error: AssetLinkError } {
  if (link.kind !== "dropbox") {
    return purpose === "stream" ? { ok: true } : { ok: false, error: "soundcloud_download" };
  }
  if (purpose === "stream" && !isAudioFileName(link.fileName ?? "")) {
    return { ok: false, error: "not_an_audio_file" };
  }
  return { ok: true };
}

/** Whether a saved link opens an AIFF file, which only some browsers play. */
export function isAiffLink(asset: { kind: TrackAssetKind; display: string }): boolean {
  if (asset.kind !== "dropbox") return false;
  const extension = extensionOf(asset.display);
  return extension === "aif" || extension === "aiff";
}
