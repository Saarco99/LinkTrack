/**
 * "Warm" contacts: the people who open the promos they get and listen
 * through. Computed from LinkTrack's own listening data only (CLAUDE.md §2.5),
 * so the artist knows whom to send to first next time.
 */

/** One delivered listening link of a contact, from `listen_link` and `feedback`. */
export interface LinkActivity {
  /** When the link went out; the most recent links weigh in. */
  sentAt: Date;
  opened: boolean;
  plays: number;
  maxDepthPercent: number;
  completed: boolean;
  willPlay: "yes" | "maybe" | "no" | null;
}

export interface Warmth {
  /** 0–100: how far this person usually gets into a promo. */
  score: number;
  warm: boolean;
  /** Promos delivered to them, opened, and listened to the end. */
  sent: number;
  opened: number;
  finished: number;
}

export const warmthRules = {
  /** Only the latest promos count, so habits can change. */
  recentLinks: 5,
  /** At or above this score a contact is warm. */
  warmScore: 70,
  /** Depth that counts as listening to the end, for a recipient who skipped the outro. */
  finishedDepthPercent: 90,
} as const;

const MAX_LINK_SCORE = 4;

function finished(link: LinkActivity): boolean {
  return link.completed || link.maxDepthPercent >= warmthRules.finishedDepthPercent;
}

/**
 * 0 not opened, 1 opened only, 2 played, 3 three quarters in, 4 to the end.
 * Saying "I'll play it" is the strongest signal there is, so it counts as 4.
 */
export function linkScore(link: LinkActivity): number {
  if (link.willPlay === "yes" || finished(link)) return MAX_LINK_SCORE;
  if (link.maxDepthPercent >= 75) return 3;
  if (link.plays > 0 || link.maxDepthPercent > 0) return 2;
  return link.opened ? 1 : 0;
}

export const NO_WARMTH: Warmth = { score: 0, warm: false, sent: 0, opened: 0, finished: 0 };

/** The average score of the most recent links, so one ignored promo does not cool a fan. */
export function warmthOf(links: readonly LinkActivity[]): Warmth {
  if (links.length === 0) return NO_WARMTH;
  const recent = [...links]
    .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())
    .slice(0, warmthRules.recentLinks);
  const total = recent.reduce((sum, link) => sum + linkScore(link), 0);
  const score = Math.round((total / (recent.length * MAX_LINK_SCORE)) * 100);
  return {
    score,
    warm: score >= warmthRules.warmScore,
    sent: links.length,
    opened: links.filter((link) => link.opened).length,
    finished: links.filter(finished).length,
  };
}

/** Contact ids warmest first; ties go to whoever finished more promos. */
export function rankByWarmth(warmth: ReadonlyMap<string, Warmth>): string[] {
  return [...warmth]
    .sort(([, a], [, b]) => b.score - a.score || b.finished - a.finished)
    .map(([contactId]) => contactId);
}

/** The warm contacts, warmest first. */
export function warmContactIds(warmth: ReadonlyMap<string, Warmth>): string[] {
  return rankByWarmth(warmth).filter((contactId) => warmth.get(contactId)?.warm);
}
