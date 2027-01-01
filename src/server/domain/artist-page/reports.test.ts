import { describe, expect, it } from "vitest";
import { PAGE_REPORT_WORDS_MAX, readPageReport } from "./reports";

const read = (fields: Record<string, string>) => readPageReport(new URLSearchParams(fields));

describe("a report about an artist page", () => {
  it("needs only a reason", () => {
    expect(read({ reason: "illegal", words: " ", email: "" })).toEqual({
      ok: true,
      report: { reason: "illegal", words: null, email: null },
    });
  });

  it("keeps the words with their lines, and the address for an answer", () => {
    expect(
      read({
        reason: "pretends",
        words: " I am\r\nthe real one\u0000 ",
        email: " nova@example.com ",
      }),
    ).toEqual({
      ok: true,
      report: { reason: "pretends", words: "I am\nthe real one", email: "nova@example.com" },
    });
  });

  it("says what is missing or wrong, each at its field", () => {
    expect(read({})).toEqual({ ok: false, errors: { reason: "noReason" } });
    expect(read({ reason: "made up" })).toEqual({ ok: false, errors: { reason: "noReason" } });
    expect(read({ reason: "other" })).toEqual({ ok: false, errors: { words: "noWords" } });
    expect(
      read({ reason: "other", words: "x".repeat(PAGE_REPORT_WORDS_MAX + 1), email: "nova" }),
    ).toEqual({ ok: false, errors: { words: "tooLong", email: "badEmail" } });
  });

  it("counts a line break as one letter, as the field does", () => {
    const words = `${"x".repeat(PAGE_REPORT_WORDS_MAX - 2)}\r\ny`;
    expect(read({ reason: "other", words }).ok).toBe(true);
  });
});
