import { describe, expect, it } from "vitest";
import { codeIn, codeTyped } from "./one-time-code";

describe("codeTyped", () => {
  it.each([
    "123456",
    "123 456",
    "123-456",
    " 123 456 ",
    "12 34 56",
    "123\u00a0456",
    "\u200e123456",
  ])("reads %j", (text) => expect(codeTyped(text)).toBe("123456"));

  it.each(["", "12345", "1234567", "123 4567", "code 123456", "12345a", "123.456"])(
    "finds none in %j",
    (text) => expect(codeTyped(text)).toBeNull(),
  );
});

describe("codeIn", () => {
  it("reads the code alone, with or without separators", () => {
    expect(codeIn("123 456")).toBe("123456");
    expect(codeIn("12-34-56\n")).toBe("123456");
  });

  it("finds the code in the words around it", () => {
    expect(codeIn("LinkTrack: 123 456")).toBe("123456");
    expect(codeIn("Your code is 123456.")).toBe("123456");
    expect(codeIn("123456 is your code, and again: 123456")).toBe("123456");
  });

  it.each([
    "",
    "Hey, love this one!",
    "https://example.com/l/a1234567b",
    "+972 50 123 4567",
    "123-456-7890",
    "1234567",
    "4111 1111 1111 1111",
  ])("finds none in %j", (text) => expect(codeIn(text)).toBeNull());

  it("does not choose between two codes", () => {
    expect(codeIn("123456 or 654321")).toBeNull();
  });
});
