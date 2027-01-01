/**
 * `off`: nothing of the artist pages exists. `testers`: only for workspaces with a platform admin
 * or somebody from the list of testers among their members, and hidden from search engines.
 * `open`: for everybody.
 */
export const ARTIST_PAGE_MODES = ["off", "testers", "open"] as const;
export type ArtistPageMode = (typeof ARTIST_PAGE_MODES)[number];
