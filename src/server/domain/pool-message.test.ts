import { expect, it } from "vitest";
import { MESSAGE_MAX } from "./pool-chat";
import { messageSchema } from "./pool-message";

const saved = (typed: unknown) => {
  const parsed = messageSchema.safeParse(typed);
  return parsed.success ? parsed.data : parsed.error.issues.map((issue) => issue.message);
};

it("keeps the words and their lines, and nothing else around them", () => {
  expect(saved("  Great drop.\r\n\r\nWho made it?\n ")).toBe("Great drop.\n\nWho made it?");
  expect(saved("a\u0000b\tc")).toBe("a b c");
  expect(saved("שלום 🎧")).toBe("שלום 🎧");
});

it("refuses nothing at all, and more than fits", () => {
  for (const nothing of ["", " \n\t ", null, undefined, 7])
    expect(saved(nothing)).toEqual(["empty"]);
  expect(saved("a".repeat(MESSAGE_MAX))).toHaveLength(MESSAGE_MAX);
  // Counted without the space around it, as it is kept.
  expect(saved(` ${"a".repeat(MESSAGE_MAX)} `)).toHaveLength(MESSAGE_MAX);
  expect(saved("a".repeat(MESSAGE_MAX + 1))).toEqual(["too_long"]);
});
