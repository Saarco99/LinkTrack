import { describe, expect, it } from "vitest";
import {
  downloadState,
  feedbackUnlocksDownload,
  mayStream,
  parsePlayLimit,
  playLimitReached,
} from "./access";

describe("parsePlayLimit", () => {
  it("reads blank as no limit", () => {
    expect(parsePlayLimit(undefined)).toEqual({ value: null });
    expect(parsePlayLimit(" ")).toEqual({ value: null });
  });

  it("accepts whole numbers from 1 to 100", () => {
    expect(parsePlayLimit("1")).toEqual({ value: 1 });
    expect(parsePlayLimit("100")).toEqual({ value: 100 });
  });

  it("refuses anything else", () => {
    for (const value of ["0", "101", "-1", "2.5", "abc", "1e2", "1000"]) {
      expect(parsePlayLimit(value)).toBeNull();
    }
  });
});

describe("play limits", () => {
  it("never stops a link without a limit", () => {
    expect(playLimitReached({ playLimit: null, plays: 500 })).toBe(false);
  });

  it("stops once the plays reach the limit", () => {
    expect(playLimitReached({ playLimit: 3, plays: 2 })).toBe(false);
    expect(playLimitReached({ playLimit: 3, plays: 3 })).toBe(true);
    expect(playLimitReached({ playLimit: 3, plays: 4 })).toBe(true);
  });

  it("lets the visit that used the last play keep streaming", () => {
    expect(mayStream({ playLimit: 1, plays: 1, visitAlreadyPlaying: true })).toBe(true);
    expect(mayStream({ playLimit: 1, plays: 1, visitAlreadyPlaying: false })).toBe(false);
    expect(mayStream({ playLimit: 2, plays: 1, visitAlreadyPlaying: false })).toBe(true);
  });
});

describe("downloads", () => {
  const ready = {
    allowDownload: true,
    hasFile: true,
    feedbackBeforeDownload: false,
    feedback: null,
  };

  it("is off unless the link allows it and there is a file", () => {
    expect(downloadState({ ...ready, allowDownload: false })).toBe("off");
    expect(downloadState({ ...ready, hasFile: false })).toBe("off");
    expect(downloadState(ready)).toBe("ready");
  });

  it("asks for a rating and a comment first when the campaign wants feedback", () => {
    const gated = { ...ready, feedbackBeforeDownload: true };
    expect(downloadState(gated)).toBe("needs_feedback");
    expect(
      downloadState({ ...gated, feedback: { rating: 4, comment: null, ownAnswers: [] } }),
    ).toBe("needs_feedback");
    expect(
      downloadState({ ...gated, feedback: { rating: null, comment: "Big tune", ownAnswers: [] } }),
    ).toBe("needs_feedback");
    expect(
      downloadState({ ...gated, feedback: { rating: 4, comment: "  ", ownAnswers: [] } }),
    ).toBe("needs_feedback");
    expect(
      downloadState({ ...gated, feedback: { rating: 4, comment: "Big tune", ownAnswers: [] } }),
    ).toBe("ready");
  });

  it("takes an answer to an own question for a comment, but still wants the stars", () => {
    const gated = { ...ready, feedbackBeforeDownload: true };
    const ownAnswers = [{ kind: "yes_maybe_no", question: "Sign it?", answer: "no" }];
    expect(downloadState({ ...gated, feedback: { rating: 2, comment: null, ownAnswers } })).toBe(
      "ready",
    );
    expect(downloadState({ ...gated, feedback: { rating: null, comment: null, ownAnswers } })).toBe(
      "needs_feedback",
    );
  });

  it("never asks for feedback when the gate is off", () => {
    expect(feedbackUnlocksDownload(null)).toBe(false);
    expect(downloadState({ ...ready, feedback: null })).toBe("ready");
  });

  it("keeps a disallowed link off even with feedback", () => {
    expect(
      downloadState({
        ...ready,
        allowDownload: false,
        feedbackBeforeDownload: true,
        feedback: { rating: 5, comment: "Yes", ownAnswers: [] },
      }),
    ).toBe("off");
  });
});
