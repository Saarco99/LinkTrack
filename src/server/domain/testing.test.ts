import { expect, it } from "vitest";
import { featuresInTesting } from "./testing";

it("has only what is for testers now", () => {
  const all = { POOL_MODE: "testers", ARTIST_PAGES: "testers", SENT_TO_YOU: "testers" } as const;
  expect(featuresInTesting(all)).toEqual(["pool", "artistPages", "sentToYou"]);
  expect(featuresInTesting({ ...all, POOL_MODE: "open" })).toEqual(["artistPages", "sentToYou"]);
  expect(featuresInTesting({ POOL_MODE: "off", ARTIST_PAGES: "open", SENT_TO_YOU: "off" })).toEqual(
    [],
  );
});
