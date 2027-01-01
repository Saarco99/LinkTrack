import { expect, it } from "vitest";
import { featuresInTesting } from "./testing";

it("has only what is for testers now", () => {
  const all = {
    POOL_MODE: "testers",
    ARTIST_PAGES: "testers",
    SENT_TO_YOU: "testers",
    PRIVATE_POOLS: "testers",
  } as const;
  expect(featuresInTesting(all)).toEqual(["pool", "artistPages", "sentToYou", "privatePools"]);
  expect(featuresInTesting({ ...all, POOL_MODE: "open", PRIVATE_POOLS: "off" })).toEqual([
    "artistPages",
    "sentToYou",
  ]);
  const none = { POOL_MODE: "off", ARTIST_PAGES: "open", SENT_TO_YOU: "off" } as const;
  expect(featuresInTesting({ ...none, PRIVATE_POOLS: "open" })).toEqual([]);
});
