import "server-only";
import { contactsWithoutPicture, saveContactPicture } from "@/server/repositories/contact-pictures";
import { lookupSoundCloudProfile, type SoundCloudProfileLookup } from "./soundcloud";

/** Lookups in one run, a second apart: a gentle pace for SoundCloud's oEmbed. */
const BATCH_SIZE = 30;
const PAUSE_MS = 1000;
/** Failures in a row that mean SoundCloud is down or wants us to slow down. */
const MAX_FAILURES = 3;

export interface FillContactPicturesDeps {
  lookup?: (profileUrl: string) => Promise<SoundCloudProfileLookup>;
  pause?: () => Promise<void>;
}

/**
 * Finds the SoundCloud picture of contacts saved without one. The contact form
 * looks it up while the artist types; an imported file has many profiles, so
 * the worker does those afterwards. A profile that answers is asked about once.
 */
export async function fillContactPictures({
  lookup = lookupSoundCloudProfile,
  pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS)),
}: FillContactPicturesDeps = {}): Promise<{ checked: number; filled: number }> {
  let checked = 0;
  let filled = 0;
  let failures = 0;
  for (const [index, target] of (await contactsWithoutPicture(BATCH_SIZE)).entries()) {
    if (index > 0) await pause();
    const result = await lookup(target.soundcloudUrl);
    if (!result.ok && result.error === "soundcloud_unreachable") {
      failures += 1;
      if (failures === MAX_FAILURES) break;
      continue;
    }
    failures = 0;
    const avatarUrl = result.ok ? result.profile.avatarUrl : null;
    await saveContactPicture(target, avatarUrl);
    checked += 1;
    if (avatarUrl) filled += 1;
  }
  return { checked, filled };
}
