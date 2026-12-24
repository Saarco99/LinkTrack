import { describe, expect, it } from "vitest";
import { KICK_LINE } from "./brand-mark";
import { stringPullFrame } from "./string-pull";

function points(d: string): [number, number][] {
  return [...d.matchAll(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);
}

describe("stringPullFrame", () => {
  it("starts and ends on the drawn waveform", () => {
    const start = points(stringPullFrame(KICK_LINE, 0));
    const end = points(stringPullFrame(KICK_LINE, 1));
    const drawn = points(KICK_LINE);
    for (const frame of [start, end]) {
      frame.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(drawn[i]![0], 1);
        expect(y).toBeCloseTo(drawn[i]![1], 1);
      });
    }
  });

  it("is a straight string fully out of the tile on the right at the turn", () => {
    const turn = points(stringPullFrame(KICK_LINE, 0.4999));
    for (const [x, y] of turn) {
      expect(y).toBeCloseTo(32, 0);
      expect(x).toBeGreaterThan(63);
    }
  });

  it("comes back in from the left as a straight string", () => {
    const back = points(stringPullFrame(KICK_LINE, 0.5));
    for (const [x, y] of back) {
      expect(y).toBeCloseTo(32, 0);
      expect(x).toBeLessThan(1);
    }
  });

  it("swings a little past the wave when it is back, then less and less", () => {
    const drawn = Math.max(...points(KICK_LINE).map(([, y]) => Math.abs(y - 32)));
    const heightAt = (t: number) =>
      Math.max(...points(stringPullFrame(KICK_LINE, t)).map(([, y]) => Math.abs(y - 32))) / drawn;
    const heights = Array.from({ length: 41 }, (_, i) => heightAt(0.8 + i * 0.005));
    const highest = Math.max(...heights);
    expect(highest).toBeGreaterThan(1.08);
    expect(highest).toBeLessThan(1.3);
    expect(Math.min(...heights)).toBeLessThan(0.98);
    expect(Math.max(...heights.slice(20))).toBeLessThan(highest - 0.03);
    expect(heightAt(1)).toBeCloseTo(1, 2);
  });

  it("straightens the pulled right end before the left end", () => {
    const early = points(stringPullFrame(KICK_LINE, 0.3));
    const drawn = points(KICK_LINE);
    const bend = (i: number) =>
      Math.abs(early[i]![1] - 32) / Math.max(Math.abs(drawn[i]![1] - 32), 1e-9);
    expect(bend(drawn.length - 20)).toBeLessThan(bend(10));
  });
});
