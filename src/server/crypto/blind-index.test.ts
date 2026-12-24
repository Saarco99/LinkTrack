import { describe, expect, it } from "vitest";
import { blindIndex, blindIndexCandidates, indexUsesCurrentKey, stableIndex } from "./blind-index";
import { createKeyring } from "./keyring";

const keyA = Buffer.alloc(32, 1).toString("base64");
const keyB = Buffer.alloc(32, 2).toString("base64");
const ringA = createKeyring(keyA);
const ringBWithA = createKeyring(keyB, [keyA]);

describe("blindIndex", () => {
  it("is deterministic, prefixed with the key id, and hides the value", () => {
    const index = blindIndex("suppression", "dj@example.com", ringA);
    expect(blindIndex("suppression", "dj@example.com", ringA)).toBe(index);
    expect(index).toMatch(new RegExp(`^${ringA.current.id}\\.[A-Za-z0-9_-]{43}$`));
    expect(index).not.toContain("dj@example.com");
  });

  it("differs per value and per key", () => {
    expect(blindIndex("suppression", "a@example.com", ringA)).not.toBe(
      blindIndex("suppression", "b@example.com", ringA),
    );
    expect(blindIndex("suppression", "a@example.com", ringA)).not.toBe(
      blindIndex("suppression", "a@example.com", ringBWithA),
    );
  });

  it("returns candidates under every key, current first, for lookups during rotation", () => {
    const candidates = blindIndexCandidates("suppression", "dj@example.com", ringBWithA);
    expect(candidates).toEqual([
      blindIndex("suppression", "dj@example.com", ringBWithA),
      blindIndex("suppression", "dj@example.com", ringA),
    ]);
    expect(indexUsesCurrentKey(candidates[0]!, ringBWithA)).toBe(true);
    expect(indexUsesCurrentKey(candidates[1]!, ringBWithA)).toBe(false);
  });
});

describe("stableIndex", () => {
  it("depends on the key and the value only, and is never a blind index", () => {
    const key = Buffer.alloc(32, 3);
    const index = stableIndex(key, "dj@example.com");
    expect(stableIndex(key, "dj@example.com")).toBe(index);
    expect(index).toMatch(/^stable\.[A-Za-z0-9_-]{43}$/);
    expect(stableIndex(key, "other@example.com")).not.toBe(index);
    expect(stableIndex(Buffer.alloc(32, 4), "dj@example.com")).not.toBe(index);
    expect(ringA.current.id).not.toBe("stable");
  });
});
