import { z } from "zod";
import { parseAssetLink } from "../track-assets";

/*
 * The SoundCloud hand-off, `/l/{token}/soundcloud` (ADR-0002, note of
 * 2026-12-17). `{{soundcloud_link}}` points there instead of at SoundCloud, so
 * LinkTrack can see the press. A GET records nothing, because link scanners
 * fetch every link in an email: the page posts to `/l/{token}/soundcloud/open`
 * from a visible tab, and only that answer carries the SoundCloud URL. A press
 * counts as an open (`soundcloud_open`), never as a play: LinkTrack cannot see
 * what happens on soundcloud.com.
 */

/** What the hand-off page posts with JavaScript. */
export const soundCloudOpenSchema = z.strictObject({
  /** The signed session id the page received when it rendered. */
  sid: z.string().max(200),
  /** `document.visibilityState === "visible"` when the request left. */
  visible: z.boolean(),
});
export type SoundCloudOpenRequest = z.infer<typeof soundCloudOpenSchema>;

/** What the button posts without JavaScript: the session only, so nothing counts. */
export const soundCloudOpenFormSchema = z.object({ sid: z.string().max(200) });

/**
 * The address to send the recipient to: a stored SoundCloud track link, in
 * the canonical form `parseAssetLink` saves. Anything else (a Dropbox link, a
 * corrupted value) gives null, so the hand-off can only ever open SoundCloud.
 */
export function soundCloudDestination(storedUrl: string): string | null {
  const parsed = parseAssetLink(storedUrl);
  if (!parsed.ok || parsed.link.kind === "dropbox") return null;
  return parsed.link.url;
}
