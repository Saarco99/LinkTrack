import { describe, expect, it } from "vitest";
import {
  CHART_LISTENERS_NEEDED,
  chartPlaces,
  chartPoints,
  pointsOf,
  type CountedListener,
} from "./pool-chart";

const listeners = (
  entryId: string,
  count: number,
  what: Partial<CountedListener> = {},
): CountedListener[] =>
  Array.from({ length: count }, () => ({ entryId, heardMost: false, pressed: false, ...what }));

it("gives a listener at most 4 points for one track", () => {
  expect(pointsOf({ heardMost: false, pressed: false })).toBe(1);
  expect(pointsOf({ heardMost: true, pressed: false })).toBe(2);
  expect(pointsOf({ heardMost: false, pressed: true })).toBe(3);
  expect(pointsOf({ heardMost: true, pressed: true })).toBe(4);
});

it("lists a track from 5 listeners on", () => {
  expect(CHART_LISTENERS_NEEDED).toBe(5);
  expect(
    chartPoints([
      ...listeners("few", 4, { heardMost: true, pressed: true }),
      ...listeners("enough", 4),
      ...listeners("enough", 1, { pressed: true }),
    ]),
  ).toEqual([{ entryId: "enough", points: 7 }]);
  expect(chartPoints([])).toEqual([]);
});

describe("the places of one track", () => {
  const chart = [
    ...Array.from({ length: 9 }, (_, at) => ({
      entryId: `house-${at}`,
      genres: ["house"] as const,
    })),
    { entryId: "both", genres: ["techno", "house"] as const },
    { entryId: "late", genres: ["techno"] as const },
  ];

  it("counts all genres, and each of its own", () => {
    expect(chartPlaces(chart, "both")).toEqual([
      { genre: null, place: 10 },
      { genre: "techno", place: 1 },
      { genre: "house", place: 10 },
    ]);
  });

  it("leaves out a place after the tenth, and a track without points", () => {
    expect(chartPlaces(chart, "late")).toEqual([{ genre: "techno", place: 2 }]);
    expect(chartPlaces(chart, "nowhere")).toEqual([]);
  });
});
