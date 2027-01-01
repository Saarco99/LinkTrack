import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCopyLine } from "./copy-line";

const TRACK = { soundSeconds: 400, format: "mp3" as const };

describe("the line of copies being made", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const wait = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);

  it("moves with the sound that passes, and never back", () => {
    const copy = createCopyLine().join(TRACK);
    copy.start();
    expect(copy.progress()).toMatchObject({ ahead: 0, percent: 0 });
    const seen = [0];
    for (const step of ["listen", "cut", "write"] as const) {
      for (const second of [100, 250, 390]) {
        copy.heard(step, second);
        seen.push(copy.progress().percent);
      }
    }
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(new Set(seen).size).toBe(seen.length);
    // Only the file itself is the end.
    copy.heard("write", 400);
    expect(copy.progress().percent).toBe(99);
    copy.heard("write", 10);
    expect(copy.progress().percent).toBe(99);
  });

  it("leaves out what need not be done", () => {
    const [first, later] = [createCopyLine().join(TRACK), createCopyLine().join(TRACK)];
    for (const copy of [first, later]) copy.start();
    later.skip("listen");
    for (const copy of [first, later]) copy.heard("write", 200);
    expect(later.progress().percent).toBeGreaterThan(first.progress().percent);
    expect(later.progress().secondsLeft).toBeLessThan(first.progress().secondsLeft);
  });

  it("says how long it takes from how long the copies before it took", () => {
    const line = createCopyLine();
    const guess = line.join(TRACK);
    const guessed = guess.progress().secondsLeft;
    guess.leave(false);
    for (let copies = 0; copies < 12; copies += 1) {
      const copy = line.join(TRACK);
      copy.start();
      wait(guessed * 3);
      copy.leave(true);
    }
    expect(line.join(TRACK).progress().secondsLeft / guessed).toBeCloseTo(3, 0);
  });

  it("counts those before it, and their time", () => {
    const line = createCopyLine();
    const [one, two, three] = [line.join(TRACK), line.join(TRACK), line.join(TRACK)];
    one.start();
    expect(three.progress().ahead).toBe(2);
    const alone = one.progress().secondsLeft;
    expect(three.progress().secondsLeft).toBeGreaterThanOrEqual(alone * 3 - 2);
    one.leave(true);
    expect(two.progress().ahead).toBe(0);
    two.leave(false);
    expect(three.progress()).toMatchObject({ ahead: 0, percent: 0 });
  });

  it("says more when it turns out to be slow", () => {
    const copy = createCopyLine().join(TRACK);
    copy.start();
    const first = copy.progress().secondsLeft;
    wait(first * 2);
    copy.heard("listen", 400);
    copy.heard("cut", 400);
    expect(copy.progress().secondsLeft).toBeGreaterThan(first);
  });
});
