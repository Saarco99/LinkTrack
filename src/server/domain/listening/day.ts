import { depthPercent, planBeacon, type Beacon, type ListenMilestone } from "./beacon";
import { DEPTH_MILESTONES } from "./depth";

/** What one person heard of one track on one day (UTC): one row in place of their visits. */
export interface HeardOnDay {
  /** The longest visit of the day, not the sum of them. */
  listenedMs: number;
  played: boolean;
  /** The furthest milestone in percent: 0, 25, 50, 75 or 100. */
  depth: number;
}
export const NOTHING_HEARD: HeardOnDay = { listenedMs: 0, played: false, depth: 0 };

/** The milestones that a stored day stands for, for the rules in planBeacon. */
const recordedOf = (row: HeardOnDay): Set<ListenMilestone> =>
  new Set<ListenMilestone>([
    // Opening the page says nothing about a track.
    "page_view",
    ...(row.played ? (["play_start"] as const) : []),
    ...DEPTH_MILESTONES.map(([, milestone]) => milestone).filter(
      (milestone) => depthPercent([milestone]) <= row.depth,
    ),
  ]);

/** The day with what a page reports about one visit, by the same rules as on a listening page. */
export function addToDay(
  row: HeardOnDay,
  report: Pick<Beacon, "visible" | "events" | "listenedMs">,
  visit: { issuedAt: Date; now: Date; trackDurationMs: number | null },
): HeardOnDay & { isNew: boolean } {
  const recorded = recordedOf(row);
  const plan = planBeacon(report, {
    sessionExists: true,
    recorded,
    sessionListenedMs: row.listenedMs,
    ...visit,
  });
  // Only a visit that has no session yet can be refused as a whole.
  if (!plan.accepted) return { ...row, isNew: false };
  const reached = new Set([...recorded, ...plan.newEvents]);
  return {
    listenedMs: plan.listenedMs,
    played: reached.has("play_start"),
    depth: depthPercent(reached),
    isNew: plan.newEvents.length + plan.listenedDeltaMs > 0,
  };
}
