/*
 * Track details from SoundCloud's official oEmbed answer, used to fill in a
 * new track from its link. oEmbed has no BPM, key, genre or length; those
 * live only in SoundCloud's private page data, which LinkTrack does not
 * scrape (CLAUDE.md §2.2).
 */

export interface SoundCloudOEmbed {
  title?: string | null;
  author_name?: string | null;
  thumbnail_url?: string | null;
  description?: string | null;
}

export interface ImportedTrackDetails {
  title: string;
  version: string;
  artistDisplay: string;
  artworkUrl: string;
  notes: string;
}

// Words that mark a bracketed suffix as a version, not part of the title
// ("(feat. Juno)" stays in the title).
const VERSION_WORDS =
  /\b(mix|remix|edit|dub|version|vip|rework|bootleg|instrumental|remaster(?:ed)?|flip|refix|cut)\b/i;
const TRAILING_BRACKETS = /\s*[([]([^()[\]]+)[)\]]\s*$/;
const PREMIERE = /^\s*(?:\[\s*premiere\s*]|premiere\s*[:|-])\s*/i;
// "Artist - Title", with a hyphen or an en or em dash between spaces.
const ARTIST_SEPARATOR = /\s+[-–—]\s+/;

function clip(value: string, max: number): string {
  return value.trim().slice(0, max).trim();
}

/** SoundCloud's 500×500 artwork, from whatever size oEmbed returned. */
export function largeArtworkUrl(url: string | null | undefined): string {
  if (!url) return "";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "";
  }
  if (parsed.protocol !== "https:" || !/(?:^|\.)sndcdn\.com$/i.test(parsed.hostname)) return "";
  parsed.pathname = parsed.pathname.replace(
    /-(?:large|t\d+x\d+|crop|original|small|badge|tiny|mini)\.(jpg|png)$/i,
    "-t500x500.$1",
  );
  return parsed.toString();
}

export function trackDetailsFromOEmbed(oembed: SoundCloudOEmbed): ImportedTrackDetails {
  const author = oembed.author_name?.trim() ?? "";
  // oEmbed titles read "<track title> by <uploader>".
  let title = oembed.title?.trim() ?? "";
  if (author && title.endsWith(` by ${author}`)) {
    title = title.slice(0, -` by ${author}`.length);
  }
  title = title.replace(PREMIERE, "");

  let artistDisplay = "";
  const separator = ARTIST_SEPARATOR.exec(title);
  if (separator && separator.index > 0) {
    artistDisplay = title.slice(0, separator.index);
    title = title.slice(separator.index + separator[0].length);
  }

  let version = "";
  const suffix = TRAILING_BRACKETS.exec(title);
  if (suffix?.[1] && VERSION_WORDS.test(suffix[1]) && suffix.index > 0) {
    version = suffix[1];
    title = title.slice(0, suffix.index);
  }

  return {
    title: clip(title, 200),
    version: clip(version, 100),
    artistDisplay: clip(artistDisplay, 200),
    artworkUrl: largeArtworkUrl(oembed.thumbnail_url),
    notes: clip(oembed.description ?? "", 5000),
  };
}
