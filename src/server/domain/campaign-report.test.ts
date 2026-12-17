import { describe, expect, it } from "vitest";
import { campaignReportCsv, summarizeCampaignReport } from "./campaign-report";

describe("summarizeCampaignReport", () => {
  it("counts bounces whether the server refused at once or reported later", () => {
    const outcome = {
      opened: false,
      wentToSoundCloud: false,
      plays: 0,
      completed: false,
      gaveFeedback: false,
      replied: false,
    };
    expect(
      summarizeCampaignReport([
        { ...outcome, state: "sent", bounceReason: "mailbox_full" },
        { ...outcome, state: "failed", bounceReason: "address_unknown" },
        { ...outcome, state: "sent", bounceReason: null },
      ]),
    ).toMatchObject({ sent: 2, bounced: 2 });
  });

  it("counts a press on the SoundCloud link as an open, never as a play", () => {
    expect(
      summarizeCampaignReport([
        {
          state: "sent",
          opened: true,
          wentToSoundCloud: true,
          plays: 0,
          completed: false,
          gaveFeedback: false,
          replied: false,
          bounceReason: null,
        },
      ]),
    ).toEqual({
      sent: 1,
      opened: 1,
      wentToSoundCloud: 1,
      played: 0,
      completed: 0,
      feedback: 0,
      replied: 0,
      bounced: 0,
    });
  });

  it("counts each sent message at the funnel stages it reached", () => {
    expect(
      summarizeCampaignReport([
        {
          state: "sent",
          opened: true,
          wentToSoundCloud: false,
          plays: 2,
          completed: true,
          gaveFeedback: true,
          replied: false,
          bounceReason: null,
        },
        {
          state: "sent",
          opened: true,
          wentToSoundCloud: false,
          plays: 0,
          completed: false,
          gaveFeedback: false,
          replied: true,
          bounceReason: null,
        },
        {
          state: "failed",
          opened: true,
          wentToSoundCloud: false,
          plays: 1,
          completed: true,
          gaveFeedback: true,
          replied: true,
          bounceReason: null,
        },
      ]),
    ).toEqual({
      sent: 2,
      opened: 2,
      wentToSoundCloud: 0,
      played: 1,
      completed: 1,
      feedback: 1,
      replied: 1,
      bounced: 0,
    });
  });

  it("returns zero counts for campaigns with no delivered messages", () => {
    expect(summarizeCampaignReport([])).toEqual({
      sent: 0,
      opened: 0,
      wentToSoundCloud: 0,
      played: 0,
      completed: 0,
      feedback: 0,
      replied: 0,
      bounced: 0,
    });
  });
});

describe("campaignReportCsv", () => {
  it("quotes CSV values and neutralizes spreadsheet formulas", () => {
    expect(campaignReportCsv(["recipient", "state"], [['=HYPERLINK("x")', "sent"]])).toBe(
      '"recipient","state"\r\n"\'=HYPERLINK(""x"")","sent"\r\n',
    );
  });
});
