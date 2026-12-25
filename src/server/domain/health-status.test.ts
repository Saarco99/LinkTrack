import { describe, expect, it } from "vitest";
import {
  backupStatus,
  diskStatus,
  licenceStatus,
  offsiteCopy,
  sendingStatus,
  workerStatus,
} from "./health-status";

const NOW = new Date("2026-12-18T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const hoursAgo = (hours: number) => minutesAgo(hours * 60);

describe("diskStatus", () => {
  it("warns from 80% used and alarms from 90%", () => {
    expect(diskStatus(0.79)).toBe("ok");
    expect(diskStatus(0.8)).toBe("warn");
    expect(diskStatus(0.899)).toBe("warn");
    expect(diskStatus(0.9)).toBe("bad");
  });
});

describe("workerStatus", () => {
  it("alarms when the worker stops checking in", () => {
    expect(workerStatus(minutesAgo(10), NOW)).toBe("ok");
    expect(workerStatus(minutesAgo(11), NOW)).toBe("warn");
    expect(workerStatus(minutesAgo(31), NOW)).toBe("bad");
    expect(workerStatus(null, NOW)).toBe("bad");
  });
});

describe("sendingStatus", () => {
  it("alarms when the worker is alive but its emails have been waiting", () => {
    const lastHeartbeat = minutesAgo(2);
    expect(sendingStatus({ lastHeartbeat, onTimeAt: minutesAgo(1) }, NOW)).toBe("ok");
    expect(sendingStatus({ lastHeartbeat, onTimeAt: minutesAgo(20) }, NOW)).toBe("warn");
    expect(sendingStatus({ lastHeartbeat, onTimeAt: minutesAgo(31) }, NOW)).toBe("bad");
  });

  it("goes by the heartbeat alone while there were no email jobs", () => {
    expect(sendingStatus({ lastHeartbeat: minutesAgo(2), onTimeAt: null }, NOW)).toBe("ok");
    expect(sendingStatus({ lastHeartbeat: null, onTimeAt: null }, NOW)).toBe("bad");
  });

  it("never looks better than the heartbeat", () => {
    expect(sendingStatus({ lastHeartbeat: minutesAgo(20), onTimeAt: minutesAgo(1) }, NOW)).toBe(
      "warn",
    );
    expect(sendingStatus({ lastHeartbeat: minutesAgo(40), onTimeAt: minutesAgo(1) }, NOW)).toBe(
      "bad",
    );
  });
});

describe("backupStatus", () => {
  it("warns after a slow night and alarms after a missed one", () => {
    expect(backupStatus(hoursAgo(26), NOW)).toBe("ok");
    expect(backupStatus(hoursAgo(27), NOW)).toBe("warn");
    expect(backupStatus(hoursAgo(31), NOW)).toBe("bad");
  });

  it("alarms when no backup was ever written", () => {
    expect(backupStatus(null, NOW)).toBe("bad");
  });

  it("warns when the backups are only on this server", () => {
    expect(backupStatus(hoursAgo(2), NOW, false)).toBe("warn");
    expect(backupStatus(hoursAgo(2), NOW, true)).toBe("ok");
    expect(backupStatus(hoursAgo(2), NOW, undefined)).toBe("ok");
  });

  it("never lets a missing copy hide a missing backup", () => {
    expect(backupStatus(hoursAgo(31), NOW, false)).toBe("bad");
    expect(backupStatus(null, NOW, false)).toBe("bad");
  });
});

describe("offsiteCopy", () => {
  it("reads what backup.sh writes under the time", () => {
    expect(offsiteCopy("2026-12-25T03:31:00Z\noff-site: google-cloud\n")).toBe(true);
    expect(offsiteCopy("2026-12-25T03:31:00Z\noff-site: none\n")).toBe(false);
  });

  it("does not guess for a file from an earlier version or a half-written one", () => {
    for (const text of ["", "2026-12-25T03:31:00Z\n", "2026-12-25T03:31:00Z\noff-site: no"]) {
      expect(offsiteCopy(text)).toBeUndefined();
    }
  });
});

describe("licenceStatus", () => {
  it("is fine for a licensed copy, and for a personal copy that never had a licence", () => {
    expect(licenceStatus("licensed", 40)).toBe("ok");
    expect(licenceStatus("missing", 1)).toBe("ok");
  });

  it("asks for attention when a licence is set but does not count", () => {
    for (const reason of ["invalid", "wrong_host", "expired"] as const) {
      expect(licenceStatus(reason, 1)).toBe("bad");
    }
  });

  it("asks for a look at a personal copy with more than one account", () => {
    expect(licenceStatus("missing", 3)).toBe("warn");
  });
});
