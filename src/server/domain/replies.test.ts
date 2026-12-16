import { describe, expect, it } from "vitest";
import { messageIdsIn, planReplySync, replySnippet, REPLY_SNIPPET_MAX } from "./replies";

describe("messageIdsIn", () => {
  it("collects ids from both headers in order, once each", () => {
    expect(
      messageIdsIn("<a@example.com>", "<x@example.com>\r\n <a@example.com> <b@example.com>"),
    ).toEqual(["<a@example.com>", "<x@example.com>", "<b@example.com>"]);
  });

  it("ignores missing headers and text without ids", () => {
    expect(messageIdsIn(null, undefined, "no ids here")).toEqual([]);
  });
});

describe("replySnippet", () => {
  it("keeps the recipient's own words and drops the quoted promo", () => {
    const text = [
      "Love it, playing it Saturday!",
      "",
      "Can I get the extended mix?",
      "",
      "On Tue, 15 Dec 2026 at 10:00, Nova Lights <nova@example.com> wrote:",
      "> Hi Mara,",
      "> here is Night Drive",
    ].join("\r\n");
    expect(replySnippet(text)).toBe("Love it, playing it Saturday! Can I get the extended mix?");
  });

  it("handles an attribution line split over two lines", () => {
    expect(
      replySnippet(
        "Big tune.\n\nOn Tue, 15 Dec 2026, Nova Lights\n<nova@example.com> wrote:\n> hi",
      ),
    ).toBe("Big tune.");
  });

  it("keeps a last line that only starts with On", () => {
    expect(replySnippet("Count me in.\nOn it this weekend")).toBe(
      "Count me in. On it this weekend",
    );
  });

  it("stops at signatures and Outlook headers", () => {
    expect(replySnippet("Thanks!\n-- \nMara\nResident DJ")).toBe("Thanks!");
    expect(replySnippet("Thanks!\n\nSent from my iPhone")).toBe("Thanks!");
    expect(replySnippet("Thanks!\n-----Original Message-----\nFrom: Nova")).toBe("Thanks!");
  });

  it("is null when nothing of their own is left", () => {
    expect(replySnippet("> just the quote")).toBeNull();
    expect(replySnippet("  \n ")).toBeNull();
  });

  it("cuts long replies at a word", () => {
    const long = `${"word ".repeat(100)}end`;
    const snippet = replySnippet(long) ?? "";
    expect(snippet.length).toBeLessThanOrEqual(REPLY_SNIPPET_MAX);
    expect(snippet.endsWith("word…")).toBe(true);
  });
});

describe("planReplySync", () => {
  const now = new Date("2026-12-16T10:00:00Z");

  it("goes on after the last UID while the mailbox keeps its numbering", () => {
    expect(
      planReplySync({
        cursor: { uidValidity: 7, lastUid: 120 },
        uidValidity: 7,
        oldestSentAt: null,
        now,
      }),
    ).toEqual({ kind: "after", uid: 120 });
  });

  it("starts from the oldest promo on the first read", () => {
    const sent = new Date("2026-12-01T09:00:00Z");
    expect(
      planReplySync({
        cursor: { uidValidity: null, lastUid: null },
        uidValidity: 7,
        oldestSentAt: sent,
        now,
      }),
    ).toEqual({ kind: "since", since: sent });
  });

  it("never reads further back than the lookback, even after renumbering", () => {
    expect(
      planReplySync({
        cursor: { uidValidity: 7, lastUid: 120 },
        uidValidity: 8,
        oldestSentAt: new Date("2025-01-01T00:00:00Z"),
        now,
      }),
    ).toEqual({ kind: "since", since: new Date("2026-09-17T10:00:00Z") });
  });
});
