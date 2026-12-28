import { describe, expect, it, vi } from "vitest";
import { createPlayerPosition, playedTo } from "./player-position";

describe("createPlayerPosition", () => {
  it("tells its listeners about 10 times a second while playing, not every frame", () => {
    const position = createPlayerPosition();
    const listener = vi.fn();
    position.subscribe(listener);
    for (let frame = 1; frame <= 60; frame += 1) position.advance((frame * 1000) / 60);
    expect(listener.mock.calls.length).toBeGreaterThanOrEqual(8);
    expect(listener.mock.calls.length).toBeLessThanOrEqual(10);
    expect(position.get()).toBeGreaterThan(900);
  });

  it("shows a jump exactly, however small, and says nothing when nothing moved", () => {
    const position = createPlayerPosition();
    const listener = vi.fn();
    position.subscribe(listener);
    position.set(40);
    expect(position.get()).toBe(40);
    position.set(40);
    expect(listener).toHaveBeenCalledTimes(1);
    position.advance(0);
    expect(position.get()).toBe(40);
  });

  it("forgets a listener that left", () => {
    const position = createPlayerPosition();
    const listener = vi.fn();
    position.subscribe(listener)();
    position.set(5000);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("playedTo", () => {
  it("follows a jump back as well as playing on", () => {
    expect(playedTo(5000, 5050)).toBe(5000);
    expect(playedTo(5000, 5100)).toBe(5100);
    expect(playedTo(5000, 1000)).toBe(1000);
  });
});
