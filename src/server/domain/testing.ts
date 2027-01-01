import type { ArtistPageMode } from "./artist-page/mode";
import type { PoolMode } from "./pool-access";
import type { PrivatePoolsMode } from "./private-pool";
import type { SentToYouMode } from "./sent-to-you";

/** What a few people can try before everybody gets it. An admin chooses who, in Admin, Testers. */
export const TESTED_FEATURES = ["pool", "artistPages", "sentToYou", "privatePools"] as const;
export type TestedFeature = (typeof TESTED_FEATURES)[number];

/** Those that only the people on the list have now. For the others the list changes nothing. */
export function featuresInTesting(modes: {
  POOL_MODE: PoolMode;
  ARTIST_PAGES: ArtistPageMode;
  SENT_TO_YOU: SentToYouMode;
  PRIVATE_POOLS: PrivatePoolsMode;
}): TestedFeature[] {
  const modeOf = {
    pool: modes.POOL_MODE,
    artistPages: modes.ARTIST_PAGES,
    sentToYou: modes.SENT_TO_YOU,
    privatePools: modes.PRIVATE_POOLS,
  };
  return TESTED_FEATURES.filter((feature) => modeOf[feature] === "testers");
}
