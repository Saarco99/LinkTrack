import { describe, expect, it } from "vitest";
import {
  isReportLinkOpen,
  publicSupportLog,
  publicSupporters,
  reportLinkExpiresAt,
  reportLinkInputSchema,
  reportPageUrl,
  summarizeTrackReport,
  type SupportCredit,
  type TrackReportMessage,
} from "./track-report";

function sent(personId: string, overrides: Partial<TrackReportMessage> = {}): TrackReportMessage {
  return {
    personId,
    state: "sent",
    opened: false,
    wentToSoundCloud: false,
    plays: 0,
    completed: false,
    gaveFeedback: false,
    replied: false,
    bounceReason: null,
    feedbackRating: null,
    feedbackWillPlay: null,
    ...overrides,
  };
}

describe("summarizeTrackReport", () => {
  it("counts people once, even when they got the track on two channels or campaigns", () => {
    expect(
      summarizeTrackReport([
        sent("mara", { opened: true, plays: 1 }),
        sent("mara", { opened: true, plays: 2, completed: true }),
        sent("ines"),
      ]),
    ).toMatchObject({ sent: 2, played: 1, completed: 1 });
  });

  it("leaves out messages that were never sent", () => {
    expect(
      summarizeTrackReport([
        sent("mara", { state: "draft", plays: 3 }),
        sent("ines", { state: "failed", bounceReason: "address_unknown" }),
        sent("juno", { state: "awaiting_manual" }),
      ]),
    ).toMatchObject({ sent: 0, played: 0, completed: 0, feedback: 0, averageRating: null });
  });

  it("only counts what a sent message's link recorded for a person sent the track twice", () => {
    expect(
      summarizeTrackReport([
        sent("mara", { state: "failed", plays: 5, completed: true }),
        sent("mara"),
      ]),
    ).toMatchObject({ sent: 1, played: 0, completed: 0 });
  });

  it("never counts a press on the SoundCloud link as a play", () => {
    expect(
      summarizeTrackReport([sent("mara", { opened: true, wentToSoundCloud: true })]),
    ).toMatchObject({
      sent: 1,
      played: 0,
    });
  });

  it("averages one rating per person, to one decimal", () => {
    expect(
      summarizeTrackReport([
        sent("mara", { gaveFeedback: true, feedbackRating: 5, feedbackWillPlay: "yes" }),
        sent("mara", { gaveFeedback: true, feedbackRating: 3 }),
        sent("ines", { gaveFeedback: true, feedbackRating: 4, feedbackWillPlay: "maybe" }),
        sent("juno", { gaveFeedback: true, feedbackRating: null, feedbackWillPlay: "yes" }),
        sent("kai"),
      ]),
    ).toEqual({
      sent: 4,
      played: 0,
      completed: 0,
      feedback: 3,
      willPlay: 2,
      rated: 2,
      averageRating: 4,
    });
    expect(
      summarizeTrackReport([
        sent("a", { gaveFeedback: true, feedbackRating: 5 }),
        sent("b", { gaveFeedback: true, feedbackRating: 4 }),
        sent("c", { gaveFeedback: true, feedbackRating: 4 }),
      ]).averageRating,
    ).toBe(4.3);
  });
});

const credit = (overrides: Partial<SupportCredit>): SupportCredit => ({
  contactId: "mara",
  creditName: "DJ Mara",
  comment: null,
  commentQuestion: null,
  rating: null,
  willPlay: null,
  updatedAt: new Date("2026-12-10T10:00:00Z"),
  ...overrides,
});

describe("publicSupportLog", () => {
  const entries = [
    {
      id: "1",
      contactId: "mara",
      supporterName: null,
      kind: "radio" as const,
      outlet: "Late Night Sessions",
      playedOn: "2026-12-05",
      url: "https://radio.example.com/late",
    },
    {
      id: "2",
      contactId: "ines",
      supporterName: null,
      kind: "dj_set" as const,
      outlet: null,
      playedOn: "2026-12-12",
      url: null,
    },
    {
      id: "3",
      contactId: null,
      supporterName: "Typed Example",
      kind: "chart" as const,
      outlet: "Top 10",
      playedOn: "2026-11-30",
      url: null,
    },
  ];

  it("names only people who agreed to be credited, with the name they chose", () => {
    const log = publicSupportLog(entries, [credit({ contactId: "mara", creditName: "DJ Mara" })]);
    expect(log.map((entry) => entry.creditedName)).toEqual([null, "DJ Mara", null]);
    expect(JSON.stringify(log)).not.toContain("Typed Example");
    expect(log.some((entry) => "contactId" in entry || "supporterName" in entry)).toBe(false);
  });

  it("lists the newest play first and always keeps where and when", () => {
    expect(publicSupportLog(entries, []).map((entry) => entry.playedOn)).toEqual([
      "2026-12-12",
      "2026-12-05",
      "2026-11-30",
    ]);
  });

  it("shows the link only with consent: its address can name the person", () => {
    expect(publicSupportLog(entries, [])[1]).toEqual({
      kind: "radio",
      outlet: "Late Night Sessions",
      playedOn: "2026-12-05",
      url: null,
      creditedName: null,
    });
    expect(publicSupportLog(entries, [credit({})])[1]?.url).toBe("https://radio.example.com/late");
  });

  it("uses the latest credit when a person agreed on two links", () => {
    const log = publicSupportLog(entries.slice(0, 1), [
      credit({ creditName: "Old Name", updatedAt: new Date("2026-12-01T00:00:00Z") }),
      credit({ creditName: "New Name", updatedAt: new Date("2026-12-09T00:00:00Z") }),
    ]);
    expect(log[0]?.creditedName).toBe("New Name");
  });
});

describe("publicSupporters", () => {
  it("shows each consenting person once, latest feedback, newest first", () => {
    expect(
      publicSupporters([
        credit({
          contactId: "mara",
          creditName: "Old",
          updatedAt: new Date("2026-12-01T00:00:00Z"),
        }),
        credit({
          contactId: "mara",
          creditName: "DJ Mara",
          comment: "Big tune, playing it Saturday.",
          commentQuestion: "Where would you play it?",
          rating: 5,
          willPlay: "yes",
          updatedAt: new Date("2026-12-09T00:00:00Z"),
        }),
        credit({
          contactId: "ines",
          creditName: "Ines",
          updatedAt: new Date("2026-12-05T00:00:00Z"),
        }),
      ]),
    ).toEqual([
      {
        name: "DJ Mara",
        quote: "Big tune, playing it Saturday.",
        question: "Where would you play it?",
        rating: 5,
        willPlay: "yes",
      },
      { name: "Ines", quote: null, question: null, rating: null, willPlay: null },
    ]);
  });

  it("drops a blank comment, and its question with it", () => {
    const blank = credit({ comment: "   ", commentQuestion: "Sign it?" });
    expect(publicSupporters([blank])[0]).toMatchObject({ quote: null, question: null });
  });
});

describe("report links", () => {
  const now = new Date("2026-12-19T12:00:00Z");

  it("opens until revoked or expired", () => {
    expect(isReportLinkOpen({ revokedAt: null, expiresAt: null }, now)).toBe(true);
    expect(
      isReportLinkOpen({ revokedAt: null, expiresAt: new Date("2026-12-20T00:00:00Z") }, now),
    ).toBe(true);
    expect(isReportLinkOpen({ revokedAt: null, expiresAt: now }, now)).toBe(false);
    expect(isReportLinkOpen({ revokedAt: now, expiresAt: null }, now)).toBe(false);
  });

  it("counts the expiry in days from now, or never", () => {
    expect(reportLinkExpiresAt(now, "never")).toBeNull();
    expect(reportLinkExpiresAt(now, "30")).toEqual(new Date("2027-01-18T12:00:00Z"));
  });

  it("builds the shared address under /r/", () => {
    expect(reportPageUrl("https://app.example.com/", "abc")).toBe("https://app.example.com/r/abc");
  });

  it("validates the create form", () => {
    expect(reportLinkInputSchema.parse({})).toEqual({ expiry: "never" });
    expect(reportLinkInputSchema.parse({ label: "For Example Records", expiry: "7" })).toEqual({
      label: "For Example Records",
      expiry: "7",
    });
    expect(reportLinkInputSchema.safeParse({ expiry: "365" }).success).toBe(false);
    expect(reportLinkInputSchema.safeParse({ label: "x".repeat(101) }).success).toBe(false);
  });
});
