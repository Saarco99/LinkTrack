import { describe, expect, it } from "vitest";
import { parseContentType, parseFields, parseMime } from "./mime";

describe("parseFields", () => {
  it("unfolds lines, lower-cases names and keeps the first of a repeated field", () => {
    const fields = parseFields("Subject: one\r\n  two\r\nX-A: 1\r\nx-a: 2\r\nnot a field");
    expect(fields.get("subject")).toBe("one two");
    expect(fields.get("x-a")).toBe("1");
    expect(fields.size).toBe(2);
  });
});

describe("parseContentType", () => {
  it("reads quoted and bare parameters", () => {
    expect(
      parseContentType('multipart/report; report-type="delivery-status";\tboundary=abc'),
    ).toEqual({
      type: "multipart/report",
      params: { "report-type": "delivery-status", boundary: "abc" },
    });
  });

  it("falls back to text/plain", () => {
    expect(parseContentType(null).type).toBe("text/plain");
    expect(parseContentType("garbage").type).toBe("text/plain");
  });
});

describe("parseMime", () => {
  it("splits multiparts, decodes quoted-printable and base64, opens embedded messages", () => {
    const raw = [
      'Content-Type: multipart/mixed; boundary="b"',
      "",
      "preamble",
      "--b",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "caf=C3=A9 and a soft=",
      " break",
      "--b",
      "Content-Type: text/plain",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from("hello").toString("base64"),
      "--b",
      "Content-Type: message/rfc822",
      "",
      "Message-ID: <x@example.com>",
      "",
      "inner",
      "--b--",
      "epilogue",
    ].join("\r\n");
    const root = parseMime(raw);
    expect(root.parts.map((part) => part.type)).toEqual([
      "text/plain",
      "text/plain",
      "message/rfc822",
    ]);
    expect(root.parts[0]?.body).toBe("café and a soft break");
    expect(root.parts[1]?.body).toBe("hello");
    expect(root.parts[2]?.parts[0]?.headers.get("message-id")).toBe("<x@example.com>");
    expect(root.parts[2]?.parts[0]?.body).toBe("inner");
  });

  it("keeps the parts of a message cut off before its closing boundary", () => {
    const root = parseMime("Content-Type: multipart/mixed; boundary=b\n\n--b\n\nfirst\n--b\n\nsec");
    expect(root.parts.map((part) => part.body)).toEqual(["first", "sec"]);
  });
});
