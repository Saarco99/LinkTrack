import { expect, it } from "vitest";
import { commentSchema } from "./pool-comment";

it("keeps line breaks and no other control character", () => {
  expect(commentSchema.parse(" Great\r\ndrop.\u0000 At 2:00\tor so. ")).toBe(
    "Great\ndrop.  At 2:00 or so.",
  );
  expect(commentSchema.parse(" \n ")).toBe("");
  expect(commentSchema.parse(null)).toBe("");
});
