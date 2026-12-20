import { describe, expect, it } from "vitest";
import {
  ALERT_CHECK_EVERY_MS,
  ALERT_RETRY_MS,
  alertStep,
  backupSignal,
  cameBack,
  diskSignal,
  sendingSignal,
  type AlertKind,
  type AlertSignal,
  type AlertState,
} from "./server-alerts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = new Date("2026-12-19T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);

describe("backupSignal", () => {
  const installedAt = ago(400 * HOUR);

  it("is broken once a night was missed, with slack for a slow one", () => {
    expect(backupSignal(ago(26 * HOUR), installedAt, NOW)).toBe("fine");
    expect(backupSignal(ago(28 * HOUR), installedAt, NOW)).toBe("unsure");
    expect(backupSignal(ago(31 * HOUR), installedAt, NOW)).toBe("broken");
  });

  it("gives a new server its first night before a missing backup counts", () => {
    expect(backupSignal(null, ago(2 * HOUR), NOW)).toBe("fine");
    expect(backupSignal(null, ago(31 * HOUR), NOW)).toBe("broken");
  });
});

describe("diskSignal", () => {
  it("is broken from 90% used and fine again only from 85%", () => {
    expect(diskSignal(0.9)).toBe("broken");
    expect(diskSignal(0.89)).toBe("unsure");
    expect(diskSignal(0.86)).toBe("unsure");
    expect(diskSignal(0.85)).toBe("fine");
  });
});

describe("sendingSignal", () => {
  it("is broken after half an hour without a worker, or with a stuck queue", () => {
    const working = { lastHeartbeat: ago(5 * MINUTE), onTimeAt: ago(MINUTE) };
    expect(sendingSignal(working, NOW)).toBe("fine");
    expect(sendingSignal({ ...working, lastHeartbeat: ago(20 * MINUTE) }, NOW)).toBe("unsure");
    expect(sendingSignal({ ...working, lastHeartbeat: ago(31 * MINUTE) }, NOW)).toBe("broken");
    expect(sendingSignal({ ...working, onTimeAt: ago(31 * MINUTE) }, NOW)).toBe("broken");
    expect(sendingSignal({ lastHeartbeat: null, onTimeAt: null }, NOW)).toBe("broken");
  });
});

describe("alertStep", () => {
  const none: AlertState = {
    since: null,
    reportedAt: null,
    fineSince: null,
    lastAttemptAt: null,
    clearedAt: null,
  };
  const seen = (over: Partial<AlertState> = {}): AlertState => ({
    ...none,
    since: ago(2 * HOUR),
    ...over,
  });
  const reported = (over: Partial<AlertState> = {}) =>
    seen({ since: ago(50 * HOUR), reportedAt: ago(49 * HOUR), ...over });
  const step = (state: AlertState | null, signal: AlertSignal, kind: AlertKind = "sending") =>
    alertStep(kind, state, signal, NOW);

  it("says nothing while all is well", () => {
    expect(step(null, "fine")).toBe("nothing");
    expect(step(none, "fine")).toBe("nothing");
    expect(step(null, "unsure")).toBe("nothing");
  });

  it("reports a problem only when it lasts, longer for what an update can cause", () => {
    expect(step(null, "broken")).toBe("remember");
    expect(step({ ...none, clearedAt: ago(90 * HOUR) }, "broken")).toBe("remember");
    const lasts: [AlertKind, number][] = [
      ["sending", 5],
      ["website", 10],
      ["disk", 30],
      ["backup", 60],
    ];
    for (const [kind, minutes] of lasts) {
      const before = seen({ since: ago(minutes * MINUTE - ALERT_CHECK_EVERY_MS) });
      expect(step(before, "broken", kind)).toBe("nothing");
      expect(step(seen({ since: ago(minutes * MINUTE) }), "broken", kind)).toBe("report");
    }
  });

  it("forgets a problem that went away before it was reported", () => {
    expect(step(seen(), "fine")).toBe("forget");
  });

  it("never reports the same problem again, however long it lasts", () => {
    expect(step(reported(), "broken")).toBe("nothing");
    expect(step(reported({ reportedAt: ago(1000 * HOUR) }), "broken")).toBe("nothing");
  });

  it("sends the all-clear once it was fine for a quarter of an hour", () => {
    expect(step(reported(), "fine")).toBe("remember_fine");
    expect(step(reported({ fineSince: ago(10 * MINUTE) }), "fine")).toBe("nothing");
    expect(step(reported({ fineSince: ago(15 * MINUTE) }), "fine")).toBe("all_clear");
  });

  it("stays quiet when a reported problem looks fixed for a moment", () => {
    expect(step(reported({ fineSince: ago(10 * MINUTE) }), "broken")).toBe("still_broken");
  });

  it("stays quiet in between, such as a disk that hovers around the limit", () => {
    expect(step(seen(), "unsure")).toBe("nothing");
    expect(step(reported({ fineSince: ago(HOUR) }), "unsure")).toBe("nothing");
  });

  it("calls a problem that comes and goes fixed only after a quiet day", () => {
    const back = reported({ clearedAt: ago(51 * HOUR) });
    expect(cameBack(back)).toBe(true);
    expect(step({ ...back, fineSince: ago(23 * HOUR) }, "fine")).toBe("nothing");
    expect(step({ ...back, fineSince: ago(24 * HOUR) }, "fine")).toBe("all_clear");

    const longAgo = reported({ clearedAt: ago(80 * HOUR) });
    expect(cameBack(longAgo)).toBe(false);
    expect(step({ ...longAgo, fineSince: ago(15 * MINUTE) }, "fine")).toBe("all_clear");
  });

  it("waits an hour before it tries an email again that did not go out", () => {
    const justTried = ago(ALERT_RETRY_MS - MINUTE);
    const triedBefore = ago(ALERT_RETRY_MS);
    expect(step(seen({ lastAttemptAt: justTried }), "broken")).toBe("nothing");
    expect(step(seen({ lastAttemptAt: triedBefore }), "broken")).toBe("report");
    const fixed = reported({ fineSince: ago(2 * HOUR) });
    expect(step({ ...fixed, lastAttemptAt: justTried }, "fine")).toBe("nothing");
    expect(step({ ...fixed, lastAttemptAt: triedBefore }, "fine")).toBe("all_clear");
  });

  /** Runs the rules over a day of checks and counts the emails. */
  function emailsOver(hours: number, signalAt: (minute: number) => AlertSignal): string[] {
    let state: AlertState = none;
    const emails: string[] = [];
    for (let minute = 0; minute < hours * 60; minute += 5) {
      const now = new Date(NOW.getTime() + minute * MINUTE);
      const next = alertStep("website", state, signalAt(minute), now);
      if (next === "remember") state = { ...none, clearedAt: state.clearedAt, since: now };
      if (next === "forget") state = { ...none, clearedAt: state.clearedAt };
      if (next === "remember_fine") state = { ...state, fineSince: now };
      if (next === "still_broken") state = { ...state, fineSince: null };
      if (next === "report") state = { ...state, reportedAt: now };
      if (next === "all_clear") state = { ...none, clearedAt: now };
      if (next === "report" || next === "all_clear") emails.push(next);
    }
    return emails;
  }

  it("sends three emails, not dozens, for a problem that comes and goes all week", () => {
    expect(
      emailsOver(7 * 24, (minute) => (Math.floor(minute / 60) % 2 === 0 ? "broken" : "fine")),
    ).toEqual(["report", "all_clear", "report"]);
  });

  it("sends nothing for a website that is gone for a few minutes every hour", () => {
    expect(emailsOver(48, (minute) => (minute % 60 < 10 ? "broken" : "fine"))).toEqual([]);
  });
});
