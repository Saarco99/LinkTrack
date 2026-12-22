import { describe, expect, it, vi } from "vitest";
import { OnePlaying } from "./one-playing";

const player = () => ({ pause: vi.fn() });

describe("OnePlaying", () => {
  it("stops every other player when one starts", () => {
    const players = new OnePlaying();
    const [first, second, third] = [player(), player(), player()];
    players.set("a", first);
    players.set("b", second);
    players.set("c", third);
    players.started("b");
    expect(first.pause).toHaveBeenCalledOnce();
    expect(second.pause).not.toHaveBeenCalled();
    expect(third.pause).toHaveBeenCalledOnce();
  });

  it("leaves out a player that left the page", () => {
    const players = new OnePlaying();
    const [first, second] = [player(), player()];
    players.set("a", first);
    players.set("b", second);
    players.set("a", null);
    players.started("b");
    expect(first.pause).not.toHaveBeenCalled();
  });

  it("keeps the newest player of a track", () => {
    const players = new OnePlaying();
    const [old, current] = [player(), player()];
    players.set("a", old);
    players.set("a", current);
    players.started("b");
    expect(old.pause).not.toHaveBeenCalled();
    expect(current.pause).toHaveBeenCalledOnce();
  });
});
