import { z } from "zod";
import { logger } from "@/lib/logger";
import {
  normalizeSoundCloudUrl,
  type SoundCloudUrlError,
} from "@/server/domain/contacts/normalize";
import {
  profileFromOEmbed,
  type SoundCloudProfile,
} from "@/server/domain/contacts/soundcloud-profile";
import {
  trackDetailsFromOEmbed,
  type ImportedTrackDetails,
} from "@/server/domain/soundcloud-import";

import {
  isAllowedSoundCloudRedirect,
  pickSoundCloudLink,
  shortLinkAddress,
} from "@/server/domain/soundcloud-share";

const log = logger.child({ component: "soundcloud" });

const OEMBED_ENDPOINT = "https://soundcloud.com/oembed";
const TIMEOUT_MS = 8000;

export type SoundCloudLookupError = "soundcloud_not_found" | "soundcloud_unreachable";
export type SoundCloudLookup =
  { ok: true; trackId: string } | { ok: false; error: SoundCloudLookupError };

const oembedResponse = z.object({
  html: z.string(),
  title: z.string().nullish(),
  author_name: z.string().nullish(),
  thumbnail_url: z.string().nullish(),
  description: z.string().nullish(),
  author_url: z.string().nullish(),
});

/**
 * The oEmbed iframe src carries the API track URL as its `url` parameter
 * (spike 2026-12-15, PROJECT_CONTEXT §3.1), in either of two spellings.
 */
export function trackIdFromOEmbedHtml(html: string): string | undefined {
  const src = /\bsrc="([^"]+)"/.exec(html)?.[1];
  if (!src) return undefined;
  let apiUrl: string | null;
  try {
    apiUrl = new URL(src.replaceAll("&amp;", "&")).searchParams.get("url");
  } catch {
    return undefined;
  }
  if (!apiUrl) return undefined;
  return (/\/tracks\/(\d+)(?:$|[/?#])/.exec(apiUrl) ??
    /^soundcloud:tracks:(\d+)$/.exec(apiUrl))?.[1];
}

type OEmbedFetch =
  { ok: true; body: z.infer<typeof oembedResponse> } | { ok: false; error: SoundCloudLookupError };

/** The link (with its secret token) goes only to SoundCloud, which issued it. */
async function fetchOEmbed(trackUrl: string, fetchImpl: typeof fetch): Promise<OEmbedFetch> {
  const endpoint = new URL(OEMBED_ENDPOINT);
  endpoint.searchParams.set("format", "json");
  endpoint.searchParams.set("url", trackUrl);

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    log.warn("oEmbed request failed", { error });
    return { ok: false, error: "soundcloud_unreachable" };
  }

  if (response.status === 404 || response.status === 403) {
    return { ok: false, error: "soundcloud_not_found" };
  }
  if (!response.ok) {
    log.warn("oEmbed answered with an error", { status: response.status });
    return { ok: false, error: "soundcloud_unreachable" };
  }

  const body = oembedResponse.safeParse(await response.json().catch(() => null));
  if (!body.success) {
    log.warn("oEmbed response had an unexpected shape");
    return { ok: false, error: "soundcloud_unreachable" };
  }
  return { ok: true, body: body.data };
}

/**
 * Resolves the numeric track id once, when the artist saves the link, so the
 * listening page never calls SoundCloud for it.
 */
export async function resolveSoundCloudTrackId(
  trackUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SoundCloudLookup> {
  const fetched = await fetchOEmbed(trackUrl, fetchImpl);
  if (!fetched.ok) return fetched;
  const trackId = trackIdFromOEmbedHtml(fetched.body.html);
  if (!trackId) {
    log.warn("oEmbed response had no track id");
    return { ok: false, error: "soundcloud_unreachable" };
  }
  return { ok: true, trackId };
}

export type SoundCloudDetailsLookup =
  { ok: true; details: ImportedTrackDetails } | { ok: false; error: SoundCloudLookupError };

/** Title, version, artist, artwork and description, to fill in a new track. */
export async function lookupSoundCloudDetails(
  trackUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SoundCloudDetailsLookup> {
  const fetched = await fetchOEmbed(trackUrl, fetchImpl);
  if (!fetched.ok) return fetched;
  // Only a single track has a track id; a playlist or profile does not.
  if (!trackIdFromOEmbedHtml(fetched.body.html)) {
    return { ok: false, error: "soundcloud_not_found" };
  }
  return { ok: true, details: trackDetailsFromOEmbed(fetched.body) };
}

export type SoundCloudProfileLookup =
  | { ok: true; profile: SoundCloudProfile }
  | { ok: false; error: SoundCloudLookupError | SoundCloudUrlError };

/**
 * The display name and picture behind a profile link, so the artist can see
 * they have the right person. Only public profile data, through SoundCloud's
 * official oEmbed; nothing is scraped (CLAUDE.md §2.2).
 */
export async function lookupSoundCloudProfile(
  input: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SoundCloudProfileLookup> {
  const url = normalizeSoundCloudUrl(await expandSoundCloudLink(input, fetchImpl));
  if (!url.ok) return url;
  const fetched = await fetchOEmbed(url.value, fetchImpl);
  if (!fetched.ok) return fetched;
  const profile = profileFromOEmbed(fetched.body, url.value);
  return profile ? { ok: true, profile } : { ok: false, error: "soundcloud_not_found" };
}

const SHORT_LINK_HOPS = 3;
const SHORT_LINK_TIMEOUT_MS = 5000;

/**
 * Turns what the artist pasted into a full SoundCloud link: picks the link out
 * of shared text and opens an `on.soundcloud.com` short link. Redirects are
 * followed by hand and only while they stay on SoundCloud over https, so a
 * pasted link can never make the server fetch another host. When the short
 * link cannot be opened, the input comes back as it was and the usual
 * validation says so.
 */
export async function expandSoundCloudLink(
  input: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const picked = pickSoundCloudLink(input);
  let current = shortLinkAddress(picked);
  for (let hop = 0; current !== null && hop < SHORT_LINK_HOPS; hop += 1) {
    let response: Response;
    try {
      response = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(SHORT_LINK_TIMEOUT_MS),
      });
    } catch (error) {
      log.warn("short link request failed", { error });
      return picked;
    }
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) return picked;
    if (!URL.canParse(location, current)) return picked;
    const next = new URL(location, current).toString();
    if (!isAllowedSoundCloudRedirect(next)) {
      log.warn("short link redirected off SoundCloud");
      return picked;
    }
    current = shortLinkAddress(next);
    if (current === null) return next;
  }
  return picked;
}
