/**
 * How much of a track someone must really hear before a listen-depth
 * milestone counts. Shared by the listening page (which queues milestones)
 * and planBeacon (which re-checks them), and free of imports so the browser
 * bundle can use it.
 *
 * The ratios apply to listened time (audio that actually played, seeks
 * excluded), never to the playhead position: seeking is not listening. A DJ
 * who drags the playhead to the last few seconds has heard a few seconds,
 * not the whole track, so the dashboard must keep showing 0 for them.
 */

/**
 * The share of the track a listener must hear for "listened to the end". Not
 * 1.0: players stop reporting progress a moment before the end, and a
 * listener who skips a long fade-out has still heard the track.
 */
export const COMPLETE_LISTENED_RATIO = 0.9;

export const DEPTH_MILESTONES = [
  [0.25, "progress_25"],
  [0.5, "progress_50"],
  [0.75, "progress_75"],
  [COMPLETE_LISTENED_RATIO, "complete"],
] as const;

export type DepthMilestone = (typeof DEPTH_MILESTONES)[number][1];

/**
 * Slack, as a share of the track's length, when the server re-checks a
 * milestone: the page's duration comes from the player and ours from the
 * stored track, and the two can differ by a second or so.
 */
export const DEPTH_TOLERANCE_RATIO = 0.02;

/** The milestones `listenedMs` of a `durationMs`-long track supports. */
export function reachedDepthMilestones(
  listenedMs: number,
  durationMs: number,
  toleranceRatio = 0,
): DepthMilestone[] {
  if (durationMs <= 0) return [];
  const heard = listenedMs / durationMs + toleranceRatio;
  return DEPTH_MILESTONES.filter(([ratio]) => heard >= ratio).map(([, milestone]) => milestone);
}
