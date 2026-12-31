/*
 * The swipe feed of the pool (ADR-0008): what a listener reads about a track.
 */

/** With fewer listeners, a number would say more about people than about the track. */
export const NUMBERS_FROM_LISTENERS = 5;
/** A role with fewer people than this is counted under "others". */
export const ROLE_NEEDS = 3;

/** More than anybody swipes through in one visit. */
export const FEED_LENGTH = 200;
/** How many tracks the page asks for at a time. */
export const FEED_BATCH = 8;

export interface FeedNumbers {
  listeners: number;
  likes: number;
  wouldPlay: number;
}

/** What everybody may read; null while few people know the track. */
export const shownNumbers = ({ listeners, likes, wouldPlay }: FeedNumbers): FeedNumbers | null =>
  listeners >= NUMBERS_FROM_LISTENERS ? { listeners, likes, wouldPlay } : null;

export interface RoleCount<Role extends string> {
  role: Role | "others";
  listeners: number;
}

/**
 * Who listens, by role, the most first. A role with fewer than 3 people goes
 * to "others", and so does everybody the total knows of who has no role any
 * more. With one such role alone, "others" would name it again, so the
 * smallest of the rest joins it.
 */
export function rolesShown<Role extends string>(
  counts: readonly { role: Role; listeners: number }[],
  total: number,
): RoleCount<Role>[] {
  const known = [...counts]
    .filter((one) => one.listeners > 0)
    .sort((a, b) => b.listeners - a.listeners || a.role.localeCompare(b.role));
  const named = known.filter((one) => one.listeners >= ROLE_NEEDS);
  const sum = (list: readonly { listeners: number }[]) =>
    list.reduce((all, one) => all + one.listeners, 0);
  let others = total - sum(named);
  while (others > 0 && others < ROLE_NEEDS && named.length > 0) {
    others += named.pop()?.listeners ?? 0;
  }
  return others > 0 ? [...named, { role: "others", listeners: others }] : named;
}
