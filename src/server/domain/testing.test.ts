import { expect, it } from "vitest";
import { featuresInTesting } from "./testing";

it("has only what is for testers now", () => {
  const both = { POOL_MODE: "testers", ARTIST_PAGES: "testers" } as const;
  expect(featuresInTesting(both)).toEqual(["pool", "artistPages"]);
  expect(featuresInTesting({ ...both, POOL_MODE: "open" })).toEqual(["artistPages"]);
  expect(featuresInTesting({ POOL_MODE: "off", ARTIST_PAGES: "open" })).toEqual([]);
});
