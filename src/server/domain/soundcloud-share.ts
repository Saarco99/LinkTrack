/*
 * Links shared from the SoundCloud app (maintainer report, 2026-12-17). The
 * app's Share sheet copies a short `on.soundcloud.com/<code>` link, often
 * inside a sentence ("Listen to Night Drive by Nova on #SoundCloud
 * https://on.soundcloud.com/AbC123"). LinkTrack picks the link out of the
 * text, and the short link is opened on the server, following redirects only
 * while they stay on SoundCloud's own hosts.
 */

const SOUNDCLOUD_SHORT_HOST = "on.soundcloud.com";

/** Hosts a short link may redirect through or to. */
const SOUNDCLOUD_REDIRECT_HOSTS: ReadonlySet<string> = new Set([
  SOUNDCLOUD_SHORT_HOST,
  "soundcloud.com",
  "www.soundcloud.com",
  "m.soundcloud.com",
]);

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/gi;

/**
 * The SoundCloud link in pasted text: the text itself when it is one link, or
 * the first SoundCloud link inside a shared sentence. Anything else comes back
 * unchanged, so the usual validation explains what is wrong.
 */
export function pickSoundCloudLink(text: string): string {
  const trimmed = text.trim();
  if (!/\s/.test(trimmed)) return trimmed;
  for (const match of trimmed.matchAll(URL_IN_TEXT)) {
    const candidate = match[0].replace(/[.,;:!?)\]]+$/, "");
    if (isSoundCloudHost(candidate)) return candidate;
  }
  return trimmed;
}

export function isSoundCloudShortLink(value: string): boolean {
  return hostOf(value) === SOUNDCLOUD_SHORT_HOST;
}

/** What follows the host in a short link; anything longer is not one. */
const SHORT_CODE = /^\/([\w-]+)\/?$/;

/**
 * The address to open for a short link, or null when it is not one. Only the
 * link's code comes from the pasted text: the rest is always SoundCloud's own.
 */
export function shortLinkAddress(value: string): string | null {
  if (!isSoundCloudShortLink(value) || !isAllowedSoundCloudRedirect(value)) return null;
  const code = SHORT_CODE.exec(new URL(value).pathname)?.[1];
  return code === undefined ? null : `https://on.soundcloud.com/${encodeURIComponent(code)}`;
}

/** Whether a redirect target may be followed: https on a SoundCloud host. */
export function isAllowedSoundCloudRedirect(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      SOUNDCLOUD_REDIRECT_HOSTS.has(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

function isSoundCloudHost(value: string): boolean {
  const host = hostOf(value);
  return host !== null && SOUNDCLOUD_REDIRECT_HOSTS.has(host);
}

function hostOf(value: string): string | null {
  try {
    return new URL(value.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
}
