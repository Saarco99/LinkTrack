import { describe, expect, it } from "vitest";
import { ALERT_KINDS } from "@/server/domain/server-alerts";
import {
  composeAllClear,
  composeServerAlert,
  composeTestAlert,
  type ServerProblem,
} from "./server-alert-email";

const TO = { appUrl: "https://promo.example.com/", name: "Nova Lights" };
const SINCE = new Date("2026-12-19T12:00:00Z");
const ABOUT = { since: SINCE, cameBack: false };
const HEALTH = "https://promo.example.com/admin/health";
const GB = 1024 ** 3;

describe("composeServerAlert", () => {
  it.each<[ServerProblem, string, string]>([
    [
      { kind: "backup", finishedAt: new Date("2026-12-17T03:31:00Z") },
      "finished on Dec 17, 2026, 3:31 AM UTC",
      "sudo ./scripts/server/backup.sh",
    ],
    [{ kind: "backup", finishedAt: null }, "has not finished a backup yet", "backup.sh"],
    [
      { kind: "disk", freeBytes: 1.5 * GB, totalBytes: 20 * GB },
      "1.5 GB free of 20 GB",
      "sudo docker builder prune -af",
    ],
    [
      { kind: "sending", lastHeartbeat: new Date("2026-12-19T11:20:00Z"), stuckSince: null },
      "last seen on Dec 19, 2026, 11:20 AM UTC",
      "restart worker",
    ],
    [{ kind: "sending", lastHeartbeat: null, stuckSince: null }, "never started", "restart worker"],
    [
      { kind: "sending", lastHeartbeat: SINCE, stuckSince: new Date("2026-12-19T11:20:00Z") },
      "waiting since Dec 19, 2026, 11:20 AM UTC",
      "restart worker",
    ],
    [
      { kind: "website" },
      "has not answered since Dec 19, 2026, 12:00 PM UTC",
      "docker-compose.server.yml restart web",
    ],
  ])("says what is wrong with %o and the one thing to do", (problem, what, todo) => {
    const { subject, body } = composeServerAlert(problem, ABOUT, TO);
    expect(subject).toMatch(/^LinkTrack: /);
    expect(body).toContain("Hi Nova Lights,");
    // Intl puts a narrow space before AM and PM.
    expect(body.replace(/\u202f/g, " ")).toContain(what);
    expect(body).toContain(todo);
    expect(body).toContain("You get this email once.");
    expect(body).toContain(HEALTH);
  });

  it("says why a problem that comes and goes gets a late all-clear", () => {
    const { body } = composeServerAlert({ kind: "website" }, { ...ABOUT, cameBack: true }, TO);
    expect(body).toContain("after a whole day without it");
    expect(body).not.toContain("You get this email once.");
  });
});

it("asks for nothing when a problem is over", () => {
  for (const kind of ALERT_KINDS) {
    const { subject, body } = composeAllClear(kind, TO);
    expect(subject).toMatch(/^LinkTrack: /);
    expect(body).toContain("You do not need to do anything.");
    expect(body).not.toContain("sudo");
  }
});

it("says a test is a test", () => {
  const { subject, body } = composeTestAlert(TO);
  expect(subject).toContain("test");
  expect(body).toContain("Nothing is wrong");
});
