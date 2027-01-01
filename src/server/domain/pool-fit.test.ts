import { describe, expect, it } from "vitest";
import { keyPlaceOf } from "./musical-key";
import { FIT_FROM, fitOf, fits, isWorthAFilter, keyName, readBpm } from "./pool-fit";

const fit = (bpm: string, key = "") => fitOf({ bpm, key })!;
const track = (bpm: number | null, musicalKey: string | null = null) => ({ bpm, musicalKey });

describe("tempo", () => {
  it.each([
    ["124", 124],
    [" 124.5 ", 125],
    ["124,4", 124],
    ["39", null],
    ["251", null],
    ["", null],
    ["fast", null],
    ["-90", null],
  ])("reads %j as %s", (text, bpm) => expect(readBpm(text)).toBe(bpm));

  it.each([
    [140, 140, true],
    [140, 70, true],
    [70, 140, true],
    [140, 147, true],
    [140, 148, false],
    [140, 133, true],
    [140, 132, false],
    // Twice 74 is as far away as 148.
    [140, 74, false],
    [87, 174, true],
    [124, 93, false],
  ])("playing %i, a track of %i fits: %s", (playing, bpm, does) =>
    expect(fits(fit(String(playing)), track(bpm))).toBe(does),
  );
});

describe("key", () => {
  const mixes = (playing: string) =>
    ["Am", "8B", "E minor", "7A", "F", "9B", "10A", "G major", "F# minor"].filter((key) =>
      fits(fit("", playing), track(null, key)),
    );

  it("takes the same place on the wheel and the next ones", () => {
    expect(mixes("8A")).toEqual(["Am", "8B", "E minor", "7A"]);
    expect(mixes("C major")).toEqual(["Am", "8B", "F", "9B", "G major"]);
  });

  it("goes around from 12 to 1", () => {
    expect(fits(fit("", "12A"), track(null, "1A"))).toBe(true);
    expect(fits(fit("", "1B"), track(null, "12B"))).toBe(true);
    expect(fits(fit("", "1B"), track(null, "12A"))).toBe(false);
  });

  it("is written as DJ programs do", () =>
    expect(["a minor", "F#", "4m"].map((text) => keyName(keyPlaceOf(text)!))).toEqual([
      "8A",
      "2B",
      "11A",
    ]));
});

it("needs all that was asked for, and leaves out a track that does not say it", () => {
  const both = fit("124", "8A");
  expect(fits(both, track(124, "Am"))).toBe(true);
  expect(fits(both, track(124, "F# minor"))).toBe(false);
  expect(fits(both, track(90, "Am"))).toBe(false);
  expect(fits(both, track(124))).toBe(false);
  expect(fits(both, track(null, "Am"))).toBe(false);
  expect(fits(both, track(124, "D dorian"))).toBe(false);
  // Only the tempo was asked for.
  expect(fits(fit("124"), track(124))).toBe(true);
});

it("leaves out what an address says and nobody can read", () => {
  expect(fitOf({ bpm: "", key: "" })).toBeNull();
  expect(fitOf({ bpm: "1e3", key: "x" })).toBeNull();
  expect(fitOf({ bpm: "1e3", key: "8a" })).toEqual({ bpm: null, key: { number: 8, minor: true } });
});

it("is offered once enough tracks say both", () => {
  const said = Array.from({ length: FIT_FROM - 1 }, () => track(124, "Am"));
  const half = [track(124), track(null, "Am"), track(124, "loud")];
  expect(isWorthAFilter([...said, ...half])).toBe(false);
  expect(isWorthAFilter([...said, track(90, "8B")])).toBe(true);
});
