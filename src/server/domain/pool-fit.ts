import { keyPlaceOf, type KeyPlace } from "./musical-key";

/*
 * "What fits my set" (issue #368): a listener says what they are playing, and
 * the feed leaves out what does not mix with it. It is a filter they set, and
 * never a part of the order "For you".
 */

export interface Fit {
  bpm: number | null;
  key: KeyPlace | null;
}

/** With fewer tracks that say both, almost every answer would be empty. */
export const FIT_FROM = 10;
/** How much faster or slower a track may be: a DJ evens out that much. */
export const TEMPO_REACH = 0.05;

/** What somebody typed, from a player that shows 124.5 as well. Null for no tempo of music. */
export function readBpm(text: string): number | null {
  if (!/^\d{2,3}([.,]\d{1,2})?$/.test(text.trim())) return null;
  const bpm = Math.round(Number(text.trim().replace(",", ".")));
  return bpm >= 40 && bpm <= 250 ? bpm : null;
}

/** From an address: what cannot be read is left out. Null when nothing is left. */
export function fitOf(written: { bpm: string; key: string }): Fit | null {
  const fit = { bpm: readBpm(written.bpm), key: keyPlaceOf(written.key) };
  return fit.bpm === null && fit.key === null ? null : fit;
}

/** As DJ programs write it: 8A. */
export const keyName = ({ number, minor }: KeyPlace): string => `${number}${minor ? "A" : "B"}`;

/** 70 and 140 are the same beat, counted in another way. */
export const temposFit = (wanted: number, bpm: number): boolean =>
  [0.5, 1, 2].some((times) => Math.abs(bpm * times - wanted) <= wanted * TEMPO_REACH);

/** The same place on the wheel, or the next one on either side in the same mode. */
export const keysFit = (wanted: KeyPlace, key: KeyPlace): boolean =>
  wanted.number === key.number ||
  (wanted.minor === key.minor && [1, 11].includes(Math.abs(wanted.number - key.number)));

interface Written {
  bpm: number | null;
  /** As the artist wrote it. */
  musicalKey: string | null;
}

/** A track that does not say what is asked for does not fit. */
export function fits({ bpm, key }: Fit, track: Written): boolean {
  if (bpm !== null && (track.bpm === null || !temposFit(bpm, track.bpm))) return false;
  if (key === null) return true;
  const theirs = keyPlaceOf(track.musicalKey ?? "");
  return theirs !== null && keysFit(key, theirs);
}

/** Whether enough tracks say both for the filter to be of use. */
export const isWorthAFilter = (tracks: readonly Written[]): boolean =>
  tracks.filter(({ bpm, musicalKey }) => bpm !== null && keyPlaceOf(musicalKey ?? "") !== null)
    .length >= FIT_FROM;
