import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit";

function clock(start = 0) {
  let time = start;
  return { now: () => time, advance: (ms: number) => (time += ms) };
}

describe("createRateLimiter", () => {
  it("allows the limit per window, then refuses until the window resets", () => {
    const time = clock();
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000 }, { now: time.now });
    expect([1, 2, 3].map(() => limiter.hit("a").allowed)).toEqual([true, true, true]);
    expect(limiter.hit("a")).toEqual({ allowed: false, retryAfterSeconds: 60 });

    time.advance(59_500);
    expect(limiter.hit("a")).toEqual({ allowed: false, retryAfterSeconds: 1 });
    time.advance(500);
    expect(limiter.hit("a").allowed).toBe(true);
  });

  it("counts each key on its own", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000 }, { now: clock().now });
    expect(limiter.hit("a").allowed).toBe(true);
    expect(limiter.hit("b").allowed).toBe(true);
    expect(limiter.hit("a").allowed).toBe(false);
  });

  it("keeps at most maxKeys keys, dropping expired windows before live ones", () => {
    const time = clock();
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000 }, { now: time.now, maxKeys: 2 });
    limiter.hit("old");
    time.advance(1000);
    limiter.hit("live");
    // "old" has expired, so it makes room and "live" keeps its count.
    limiter.hit("new");
    expect(limiter.hit("live").allowed).toBe(false);

    // Both remaining windows are live: the oldest one goes.
    limiter.hit("newest");
    expect(limiter.hit("live").allowed).toBe(true);
  });
});
