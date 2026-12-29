/**
 * The fixed genres of the track pool (ADR-0007). `track.genre` stays free
 * text. The ids are stored, so they never change; the names people read are
 * in the translations ("genres").
 */
export const GENRES = [
  "afro_house",
  "ambient",
  "bass_house",
  "breaks",
  "deep_house",
  "disco",
  "drum_and_bass",
  "dubstep",
  "electro",
  "electronica",
  "garage",
  "hard_techno",
  "hardstyle",
  "hip_hop",
  "house",
  "indie_dance",
  "melodic_techno",
  "minimal",
  "minimal_house",
  "pop",
  "progressive_house",
  "psytrance",
  "rnb",
  "tech_house",
  "techno",
  "trance",
  "other",
] as const;
export type Genre = (typeof GENRES)[number];

const known = new Set<string>(GENRES);

/** Stored genres that are still on the list. */
export const knownGenres = (stored: readonly string[]): Genre[] =>
  stored.filter((genre): genre is Genre => known.has(genre));
