import { describe, expect, it } from "vitest";
import { wordsPrint } from "./message-words";

const shown = { subject: "Night Drive", body: "Hi Maya", toAddress: "maya@example.com" };

describe("wordsPrint", () => {
  it("is the same for the same words, whatever the case of the address", () => {
    expect(wordsPrint({ ...shown })).toBe(wordsPrint(shown));
    expect(wordsPrint({ ...shown, toAddress: "Maya@Example.com" })).toBe(wordsPrint(shown));
  });

  it.each([
    { subject: "Harbour Lights" },
    { subject: null },
    { body: "Hi Maya " },
    { body: null },
    { toAddress: "maya@example.org" },
    { toAddress: null },
  ])("changes with %o", (change) => {
    expect(wordsPrint({ ...shown, ...change })).not.toBe(wordsPrint(shown));
  });

  it("keeps the subject and the text apart", () => {
    expect(wordsPrint({ ...shown, subject: "a", body: "bc" })).not.toBe(
      wordsPrint({ ...shown, subject: "ab", body: "c" }),
    );
  });
});
