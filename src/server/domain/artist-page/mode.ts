/**
 * `off`: nothing of the artist pages exists. `admins`: only for workspaces with a platform admin
 * among their members, and hidden from search engines. `open`: for everybody.
 */
export const ARTIST_PAGE_MODES = ["off", "admins", "open"] as const;
export type ArtistPageMode = (typeof ARTIST_PAGE_MODES)[number];
