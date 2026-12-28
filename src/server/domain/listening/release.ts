import type { WillPlay } from "./feedback";

/*
 * Totals of a link to a release, from what happened on each of its tracks.
 * They go into the link's own columns, so every list that reads a link works
 * for both kinds of campaign.
 */

/**
 * How much of a release someone heard: the average of its tracks' depths, so
 * one of four tracks heard to the end is 25 %. Tracks never played count as 0,
 * and a few seconds of one of them is still 1 %, not nothing.
 */
export function releaseDepthPercent(depths: readonly number[], trackCount: number): number {
  if (trackCount <= 0) return 0;
  const sum = depths.reduce((total, depth) => total + depth, 0);
  if (sum <= 0) return 0;
  return Math.min(100, Math.max(1, Math.floor(sum / trackCount)));
}

/** The best "Will you play it?" answer over the tracks; null when none was given. */
export function bestWillPlay(answers: readonly (WillPlay | null)[]): WillPlay | null {
  return (["yes", "maybe", "no"] as const).find((answer) => answers.includes(answer)) ?? null;
}
