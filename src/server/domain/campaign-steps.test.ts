import { describe, expect, it } from "vitest";
import { parseStepNotice, stepNoticeParams, stepsDone, type StepNotice } from "./campaign-steps";

describe("stepsDone", () => {
  it("ticks only the details of a new campaign", () => {
    expect(stepsDone({ recipients: 0, messageWritten: false, drafts: 0 })).toEqual({
      details: true,
      recipients: false,
      message: false,
      review: false,
    });
  });

  it("keeps the review open while a message waits for approval", () => {
    const done = stepsDone({ recipients: 3, messageWritten: true, drafts: 1 });
    expect(done).toMatchObject({ recipients: true, message: true, review: false });
  });

  it("ticks the review once nothing waits for approval", () => {
    expect(stepsDone({ recipients: 3, messageWritten: true, drafts: 0 }).review).toBe(true);
  });

  it("never ticks the review of a campaign without people", () => {
    expect(stepsDone({ recipients: 0, messageWritten: true, drafts: 0 }).review).toBe(false);
  });
});

describe("step notices", () => {
  it.each<StepNotice>([
    { kind: "created" },
    { kind: "added", added: 12, skipped: 1 },
    { kind: "message", updated: 4, kept: 0 },
  ])("survive the address: $kind", (notice) => {
    expect(parseStepNotice(stepNoticeParams(notice))).toEqual(notice);
  });

  it.each([
    {},
    { saved: "nonsense" },
    { saved: "people" },
    { saved: "people", added: "-1", skipped: "0" },
    { saved: "people", added: ["1", "2"], skipped: "0" },
    { saved: "message", updated: "<b>", kept: "0" },
  ])("ignore anything else: %j", (query) => {
    expect(parseStepNotice(query)).toBeNull();
  });
});
