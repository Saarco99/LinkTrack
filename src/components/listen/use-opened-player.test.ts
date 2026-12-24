import { describe, expect, it } from "vitest";
import type { Player } from "./listening-player";
import { keptPlayer } from "./use-opened-player";

const preparing: Player = { kind: "preparing", durationMs: 1000 };
const audio = (src: string): Player => ({ kind: "audio", src, peaks: null, durationMs: 1000 });

describe("keptPlayer", () => {
  it("keeps what is there, so the music does not start over", () => {
    expect(keptPlayer(audio("/a"), audio("/a?copy=1"))).toEqual(audio("/a"));
    expect(keptPlayer(audio("/a"), { kind: "none" })).toEqual(audio("/a"));
  });

  it("takes the player of a track that was still being prepared", () => {
    expect(keptPlayer(preparing, audio("/a"))).toEqual(audio("/a"));
    expect(keptPlayer(preparing, { kind: "none" })).toEqual({ kind: "none" });
    expect(keptPlayer(preparing, preparing)).toBe(preparing);
  });
});
