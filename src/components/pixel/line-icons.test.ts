import { describe, expect, it } from "vitest";
import { PIXEL_ICON_NAMES } from "./icons";
import { LINE_ICONS } from "./line-icons";

describe("line icons for the smooth look", () => {
  it("have one for every pixel icon, and no other", () => {
    expect(Object.keys(LINE_ICONS).sort()).toEqual([...PIXEL_ICON_NAMES].sort());
  });

  it("are all icon components", () => {
    for (const [name, { icon }] of Object.entries(LINE_ICONS)) {
      expect(["function", "object"], name).toContain(typeof icon);
    }
  });
});
