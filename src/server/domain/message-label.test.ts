import { describe, expect, it } from "vitest";
import { messageLabel, messageLabelVariant } from "./message-label";
import { MESSAGE_STATES } from "./message-state";

const at = new Date("2026-12-20T10:00:00Z");
const sent = {
  state: "sent",
  firstViewedAt: null,
  plays: 0,
  replied: false,
  bounced: false,
} as const;

describe("messageLabel", () => {
  it("says sent until the recipient does something", () => {
    expect(messageLabel(sent)).toBe("sent");
  });

  it("shows the furthest thing the recipient did", () => {
    expect(messageLabel({ ...sent, firstViewedAt: at })).toBe("opened");
    expect(messageLabel({ ...sent, firstViewedAt: at, plays: 2 })).toBe("played");
    expect(messageLabel({ ...sent, firstViewedAt: at, plays: 2, replied: true })).toBe("replied");
    expect(messageLabel({ ...sent, replied: true })).toBe("replied");
  });

  it("keeps every other state, also when the link was opened or played", () => {
    for (const state of MESSAGE_STATES.filter((one) => one !== "sent")) {
      expect(messageLabel({ ...sent, state, firstViewedAt: at, plays: 3, replied: true })).toBe(
        state,
      );
    }
  });
});

describe("an email that came back", () => {
  it("says so, also when they opened the link from another message", () => {
    expect(messageLabel({ ...sent, bounced: true })).toBe("bounced");
    expect(messageLabel({ ...sent, firstViewedAt: at, plays: 2, bounced: true })).toBe("bounced");
    expect(messageLabelVariant("bounced")).toBe("destructive");
  });
});

describe("messageLabelVariant", () => {
  it("sets what the recipient did apart from sent and failed", () => {
    expect(messageLabelVariant("sent")).toBe("secondary");
    expect(messageLabelVariant("opened")).toBe("success");
    expect(messageLabelVariant("played")).toBe("success");
    expect(messageLabelVariant("replied")).toBe("success");
    expect(messageLabelVariant("failed")).toBe("destructive");
  });
});
