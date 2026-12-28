import { describe, expect, it } from "vitest";
import { bestWillPlay, releaseDepthPercent } from "./release";

describe("releaseDepthPercent", () => {
  it("averages over every track, also the ones never played", () => {
    expect(releaseDepthPercent([100], 4)).toBe(25);
    expect(releaseDepthPercent([100, 50, 25], 3)).toBe(58);
    expect(releaseDepthPercent([100, 100], 2)).toBe(100);
  });

  it("does not round a few seconds of one track down to nothing", () => {
    expect(releaseDepthPercent([2, 0, 0, 0], 4)).toBe(1);
  });

  it("is 0 with nothing heard and stays within 100", () => {
    expect(releaseDepthPercent([], 3)).toBe(0);
    expect(releaseDepthPercent([], 0)).toBe(0);
    expect(releaseDepthPercent([100, 100, 100], 2)).toBe(100);
  });
});

describe("bestWillPlay", () => {
  it("prefers yes, then maybe, then no", () => {
    expect(bestWillPlay(["no", "maybe", "yes"])).toBe("yes");
    expect(bestWillPlay(["no", null, "maybe"])).toBe("maybe");
    expect(bestWillPlay([null, "no"])).toBe("no");
    expect(bestWillPlay([null])).toBeNull();
  });
});
