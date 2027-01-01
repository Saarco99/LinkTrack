import { describe, expect, it } from "vitest";
import { keyOrder, keyPlaceOf } from "./musical-key";

const written = (text: string) => {
  const place = keyPlaceOf(text);
  return place && `${place.number}${place.minor ? "A" : "B"}`;
};

describe("a key as people write it", () => {
  it.each([
    ["8A", "Am", "A minor", "a min", "A-minor", "08a", "1m", " A  Minor "],
    ["8B", "C", "C major", "Cmaj", "CM", "1d"],
    ["11A", "F#m", "F♯ minor", "Gbm", "G flat minor", "4m"],
    ["6B", "Bb", "B♭ major", "A#", "11d"],
    ["5A", "Cm", "10m"],
    ["1A", "G#m", "Abm", "6m"],
    ["12B", "E", "5d"],
    ["7B", "F", "12d"],
    ["1B", "B", "B major", "6d"],
  ])("%s is the same as the others in its row", (place, ...ways) => {
    for (const way of ways) expect([way, written(way)]).toEqual([way, place]);
    expect(written(place)).toBe(place);
  });

  it("says nothing about what is no key", () => {
    for (const text of ["", "13A", "0A", "H", "fast", "A minor or C", "Dream", "128"]) {
      expect([text, keyPlaceOf(text)]).toEqual([text, null]);
    }
  });

  it("goes around the wheel, minor first", () => {
    const sorted = ["C", "Am", "F", "Dm", "G#m"].toSorted(
      (a, b) => keyOrder(keyPlaceOf(a)!) - keyOrder(keyPlaceOf(b)!),
    );
    expect(sorted).toEqual(["G#m", "Dm", "F", "Am", "C"]);
  });
});
