import { z } from "zod";

export const PROFILE_LINK_NAMES = [
  "soundcloud",
  "instagram",
  "spotify",
  "beatport",
  "bandcamp",
  "website",
] as const;
export type ProfileLinkName = (typeof PROFILE_LINK_NAMES)[number];

export interface ShownLink {
  name: ProfileLinkName;
  url: string;
}

/** The links a page shows, in their order. An address with http stays off it. */
export const linksShown = (links: Partial<Record<ProfileLinkName, string>>): ShownLink[] =>
  PROFILE_LINK_NAMES.flatMap((name) => {
    const url = links[name];
    return url?.startsWith("https://") ? [{ name, url }] : [];
  });

// A link labelled "SoundCloud" must point at SoundCloud, so recipients are
// never sent somewhere the label does not say. The website may be anything.
const LINK_HOSTS: Record<ProfileLinkName, readonly string[] | null> = {
  soundcloud: ["soundcloud.com"],
  instagram: ["instagram.com"],
  spotify: ["open.spotify.com", "spotify.link"],
  beatport: ["beatport.com"],
  bandcamp: ["bandcamp.com"],
  website: null,
};

// Zod runs the host check even after the URL check failed, so this must not
// throw on text that is not a URL.
function onHost(url: string, hosts: readonly string[]): boolean {
  if (!URL.canParse(url)) return false;
  const hostname = new URL(url).hostname.toLowerCase();
  return hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

/** "soundcloud.com/nova" → "https://soundcloud.com/nova": how people copy links. */
export function withHttps(value: string): string {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(value) ? `https://${value}` : value;
}

function linkField(name: ProfileLinkName) {
  const hosts = LINK_HOSTS[name];
  return z
    .string()
    .max(500, { error: "tooLong" })
    .transform(withHttps)
    .pipe(z.url({ protocol: /^https?$/, error: "invalidUrl" }))
    .refine((url) => hosts === null || onHost(url, hosts), { error: "wrongHost" })
    .optional();
}

export const artistNameLimit = 100;

export const artistProfileInputSchema = z
  .object({
    displayName: z
      .string({ error: "required" })
      .min(1, { error: "required" })
      .max(artistNameLimit, { error: "tooLong" }),
    bio: z.string().max(2000, { error: "tooLong" }).optional(),
    signature: z.string().max(1000, { error: "tooLong" }).optional(),
    soundcloud: linkField("soundcloud"),
    instagram: linkField("instagram"),
    spotify: linkField("spotify"),
    beatport: linkField("beatport"),
    bandcamp: linkField("bandcamp"),
    website: linkField("website"),
  })
  .transform(({ displayName, bio, signature, ...links }) => ({
    displayName,
    bio,
    signature,
    links: Object.fromEntries(
      Object.entries(links).filter(([, value]) => value !== undefined),
    ) as Partial<Record<ProfileLinkName, string>>,
  }));

export type ArtistProfileInput = z.output<typeof artistProfileInputSchema>;

export const ARTIST_PROFILE_FIELDS = [
  "displayName",
  "bio",
  "signature",
  ...PROFILE_LINK_NAMES,
] as const;
