import { expect, it } from "vitest";
import { readBody } from "./read-body";

const sending = (body: string | null) =>
  new Request("https://example.com", body === null ? {} : { method: "POST", body });

it("reads a body up to its limit, and no more", async () => {
  expect(await readBody(sending(null), 4)).toBe("");
  expect(await readBody(sending("abcd"), 4)).toBe("abcd");
  expect(await readBody(sending("abcde"), 4)).toBeNull();
  // Bytes, not letters.
  expect(await readBody(sending("ééé"), 4)).toBeNull();
});
