import { describe, expect, it } from "vitest";
import { backupStatus, diskStatus, workerStatus } from "./health-status";

const NOW = new Date("2026-12-18T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const hoursAgo = (hours: number) => minutesAgo(hours * 60);

describe("diskStatus", () => {
  it("warns from 80% used and alarms from 95%", () => {
    expect(diskStatus(0.79)).toBe("ok");
    expect(diskStatus(0.8)).toBe("warn");
    expect(diskStatus(0.949)).toBe("warn");
    expect(diskStatus(0.95)).toBe("bad");
  });
});

describe("workerStatus", () => {
  it("is ok within 10 minutes of the last heartbeat, warns up to 30", () => {
    expect(workerStatus(minutesAgo(10), NOW)).toBe("ok");
    expect(workerStatus(minutesAgo(11), NOW)).toBe("warn");
    expect(workerStatus(minutesAgo(30), NOW)).toBe("warn");
    expect(workerStatus(minutesAgo(31), NOW)).toBe("bad");
  });

  it("alarms when the worker never reported", () => {
    expect(workerStatus(null, NOW)).toBe("bad");
  });
});

describe("backupStatus", () => {
  it("is ok within 26 hours, warns up to 50", () => {
    expect(backupStatus(hoursAgo(26), NOW)).toBe("ok");
    expect(backupStatus(hoursAgo(27), NOW)).toBe("warn");
    expect(backupStatus(hoursAgo(50), NOW)).toBe("warn");
    expect(backupStatus(hoursAgo(51), NOW)).toBe("bad");
    expect(backupStatus(null, NOW)).toBe("bad");
  });
});
