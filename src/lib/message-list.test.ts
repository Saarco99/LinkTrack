import { describe, expect, it } from "vitest";
import { messageList } from "./message-list";

describe("messageList", () => {
  it("returns the strings of a message array in order", () => {
    expect(messageList(["First step.", "Second step."])).toEqual(["First step.", "Second step."]);
  });

  it("drops entries that are not text, or are empty", () => {
    expect(messageList(["Keep me.", 3, null, { a: "b" }, "  ", "Me too."])).toEqual([
      "Keep me.",
      "Me too.",
    ]);
  });

  it("returns an empty list for anything but an array", () => {
    expect(messageList("One sentence.")).toEqual([]);
    expect(messageList(undefined)).toEqual([]);
    expect(messageList({ 0: "Not a list" })).toEqual([]);
  });
});

describe("the lists in the English messages", () => {
  it("are all non-empty lists of text", async () => {
    const { default: en } = await import("@/i18n/messages/en.json");
    const lists = [
      ...Object.values(en.guide.sections).map((section) => section.steps),
      ...Object.values(en.features.sections).map((section) => section.points),
      en.features.notYet,
      en.plans.included,
    ];
    for (const list of lists) {
      expect(list.length).toBeGreaterThan(0);
      expect(messageList(list)).toEqual(list);
    }
  });
});
