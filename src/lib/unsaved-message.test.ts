import { describe, expect, it } from "vitest";
import { typedSince } from "./unsaved-message";

const saved = { subject: "Night Drive", body: "Hi" };
const typed = { subject: "Night Drive", body: "Hi, this one is for your set" };

describe("typedSince", () => {
  it("gives back what was typed on top of the same saved message", () => {
    expect(typedSince(JSON.stringify({ saved, typed }), saved)).toEqual(typed);
    expect(typedSince(JSON.stringify({ saved: null, typed }), null)).toEqual(typed);
  });

  it("lets the saved message win once it changed", () => {
    expect(typedSince(JSON.stringify({ saved, typed }), typed)).toBeNull();
    expect(typedSince(JSON.stringify({ saved: null, typed }), saved)).toBeNull();
    expect(typedSince(JSON.stringify({ saved, typed }), null)).toBeNull();
  });

  it("ignores what it cannot read", () => {
    expect(typedSince(null, null)).toBeNull();
    expect(typedSince("{", null)).toBeNull();
    expect(typedSince(JSON.stringify({ saved: null, typed: { subject: 1 } }), null)).toBeNull();
  });
});
