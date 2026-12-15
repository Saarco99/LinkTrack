/** The only third-party origin a listening page may load (ADR-0002 §3). */
export const SOUNDCLOUD_WIDGET_ORIGIN = "https://w.soundcloud.com";
export const SOUNDCLOUD_WIDGET_API_URL = `${SOUNDCLOUD_WIDGET_ORIGIN}/player/api.js`;

const SECRET_TOKEN = /^s-[A-Za-z0-9]+$/;
const TRACK_ID = /^\d+$/;

/** The `s-…` segment of a stored secret link, if it has one. */
export function soundCloudSecretToken(trackUrl: string): string | null {
  let segments: string[];
  try {
    segments = new URL(trackUrl).pathname.split("/").filter(Boolean);
  } catch {
    return null;
  }
  const last = segments.length === 3 ? segments[2] : undefined;
  return last !== undefined && SECRET_TOKEN.test(last) ? last : null;
}

/**
 * The widget iframe src in the format oEmbed returns for secret links: the API
 * track URL plus the secret token as its own parameter (PROJECT_CONTEXT §3.1,
 * spike 2026-12-15). Null when the stored id is not a numeric track id.
 */
export function soundCloudWidgetSrc(trackId: string, secretToken: string | null): string | null {
  if (!TRACK_ID.test(trackId)) return null;
  const src = new URL("/player/", SOUNDCLOUD_WIDGET_ORIGIN);
  src.searchParams.set("url", `https://api.soundcloud.com/tracks/${trackId}`);
  if (secretToken !== null && SECRET_TOKEN.test(secretToken)) {
    src.searchParams.set("secret_token", secretToken);
  }
  src.searchParams.set("auto_play", "false");
  src.searchParams.set("hide_related", "true");
  src.searchParams.set("show_comments", "false");
  src.searchParams.set("show_reposts", "false");
  src.searchParams.set("show_teaser", "false");
  src.searchParams.set("visual", "false");
  return src.toString();
}
