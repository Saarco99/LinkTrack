import { describe, expect, it } from "vitest";
import { parsePlainTextDoc } from "./plain-text-doc";

describe("parsePlainTextDoc", () => {
  it("reads headings and paragraphs", () => {
    expect(parsePlainTextDoc("# Terms\n\nFirst line.\n\n## Your account\nSecond one.")).toEqual([
      { kind: "h1", text: "Terms" },
      { kind: "p", text: "First line." },
      { kind: "h2", text: "Your account" },
      { kind: "p", text: "Second one." },
    ]);
  });

  it("keeps the line breaks inside a paragraph and splits on blank lines", () => {
    expect(parsePlainTextDoc("- one\n- two\n \n\nAfter the list.\n")).toEqual([
      { kind: "p", text: "- one\n- two" },
      { kind: "p", text: "After the list." },
    ]);
  });

  it("reads text pasted with Windows line ends", () => {
    expect(parsePlainTextDoc("# Terms\r\n\r\nOne.\r\n\r\nTwo.")).toEqual([
      { kind: "h1", text: "Terms" },
      { kind: "p", text: "One." },
      { kind: "p", text: "Two." },
    ]);
  });

  it("treats HTML and any other markup as plain text", () => {
    expect(parsePlainTextDoc('<script>alert("hi")</script>\n\n### Small\n\n#NoSpace')).toEqual([
      { kind: "p", text: '<script>alert("hi")</script>' },
      { kind: "p", text: "### Small" },
      { kind: "p", text: "#NoSpace" },
    ]);
  });

  it("returns nothing for empty text and empty headings", () => {
    expect(parsePlainTextDoc(" \n\n")).toEqual([]);
    expect(parsePlainTextDoc("# \n\n##  ")).toEqual([]);
  });
});
