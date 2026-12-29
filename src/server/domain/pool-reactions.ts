/** What a listener can press on a track in the pool. Free of imports: the buttons use it too. */
export const POOL_REACTIONS = ["like", "wouldPlay"] as const;
export type PoolReaction = (typeof POOL_REACTIONS)[number];

/** From this share on, in percent, a listener heard most of the track. */
export const HEARD_MOST_PERCENT = 75;
