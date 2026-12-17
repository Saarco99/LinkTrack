import "server-only";
import {
  checkAssetPurpose,
  parseAssetLink,
  type AssetLinkError,
  type TrackAssetPurpose,
} from "@/server/domain/track-assets";
import { insertTrackAsset } from "@/server/repositories/track-assets";
import {
  expandSoundCloudLink,
  resolveSoundCloudTrackId,
  type SoundCloudLookupError,
} from "./soundcloud";

export type AddTrackAssetError = AssetLinkError | SoundCloudLookupError | "track_not_found";

/**
 * Checks a pasted link, resolves SoundCloud's track id, and stores the link
 * encrypted. Dropbox links are not fetched yet: the real-file spike must first
 * confirm how Dropbox answers (PROJECT_CONTEXT §3.4).
 */
export async function addTrackAssetFromLink(
  workspaceId: string,
  trackId: string,
  input: { url: string; purpose: TrackAssetPurpose },
  lookup: typeof resolveSoundCloudTrackId = resolveSoundCloudTrackId,
  expand: (url: string) => Promise<string> = expandSoundCloudLink,
): Promise<{ ok: true } | { ok: false; error: AddTrackAssetError }> {
  const parsed = parseAssetLink(await expand(input.url));
  if (!parsed.ok) return parsed;
  const purposeCheck = checkAssetPurpose(parsed.link, input.purpose);
  if (!purposeCheck.ok) return purposeCheck;

  let soundcloudTrackId: string | undefined;
  if (parsed.link.kind !== "dropbox") {
    const resolved = await lookup(parsed.link.url);
    if (!resolved.ok) return resolved;
    soundcloudTrackId = resolved.trackId;
  }

  const inserted = await insertTrackAsset(workspaceId, trackId, {
    kind: parsed.link.kind,
    purpose: input.purpose,
    url: parsed.link.url,
    display: parsed.link.display,
    soundcloudTrackId,
  });
  return inserted ? { ok: true } : { ok: false, error: "track_not_found" };
}
