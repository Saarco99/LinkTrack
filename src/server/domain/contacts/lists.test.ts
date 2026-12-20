import { describe, expect, it } from "vitest";
import { NEW_LIST, normalizeListName, parseListChoice } from "./lists";

describe("normalizeListName", () => {
  it("stores a list name like a tag: one label, trimmed and lowercase", () => {
    expect(normalizeListName("  Techno DJs ")).toEqual({ ok: true, name: "techno djs" });
    expect(normalizeListName(" ")).toEqual({ ok: false, error: "required" });
    expect(normalizeListName("a, b")).toEqual({ ok: false, error: "invalid" });
    expect(normalizeListName("x".repeat(51))).toEqual({ ok: false, error: "too_long" });
  });
});

describe("parseListChoice", () => {
  it("uses the picked list", () => {
    expect(parseListChoice({ list: "Openers", newName: "ignored" })).toEqual({
      ok: true,
      name: "openers",
    });
  });

  it("uses the typed name when a new list is picked", () => {
    expect(parseListChoice({ list: NEW_LIST, newName: " Labels " })).toEqual({
      ok: true,
      name: "labels",
    });
    expect(parseListChoice({ list: NEW_LIST, newName: "" })).toEqual({
      ok: false,
      error: "required",
    });
  });

  it("asks for a list when none is picked", () => {
    expect(parseListChoice({ list: "", newName: "" })).toEqual({
      ok: false,
      error: "pick_list",
    });
    expect(parseListChoice({ list: null, newName: null })).toEqual({
      ok: false,
      error: "pick_list",
    });
  });

  it("can never take the new-list choice for a real list name", () => {
    expect(normalizeListName(NEW_LIST).ok).toBe(false);
  });
});
