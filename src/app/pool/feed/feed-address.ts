import type { Genre } from "@/server/domain/genres";
import { POOL_ORDERS, type PoolOrder } from "@/server/domain/pool";
import { keyName, type Fit } from "@/server/domain/pool-fit";

/** Which tracks the feed has, and in which order. All of it is in the address. */
export interface FeedAddress {
  order: PoolOrder;
  genre: Genre | null;
  /** What the tracks have to mix with. The Top 10 is the same for everybody, and leaves it alone. */
  fit: Fit | null;
}

export function addressOf({ order, genre, fit }: FeedAddress): string {
  const query = new URLSearchParams();
  if (genre) query.set("genre", genre);
  if (fit?.bpm) query.set("bpm", String(fit.bpm));
  if (fit?.key) query.set("key", keyName(fit.key));
  if (order !== POOL_ORDERS[0]) query.set("order", order);
  return query.size > 0 ? `/pool?${query}` : "/pool";
}
