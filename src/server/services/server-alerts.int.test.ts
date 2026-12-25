import { randomUUID } from "node:crypto";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import { env } from "@/lib/env";
import { db } from "@/server/db/client";
import { serverAlert, user } from "@/server/db/schema";
import { EMAIL_DISPATCH_QUEUE, EMAIL_SWEEP_QUEUE } from "@/server/jobs/email";
import { HEALTH_QUEUE } from "@/server/jobs/health";
import { setAlertsWanted } from "@/server/repositories/server-alerts";
import type { ServerProblem } from "./server-alert-email";
import type { AlertReading } from "./server-alerts";
import { sendingState } from "./system-health";
import type { sendSystemEmail, SystemEmailOutcome } from "./system-mail";

const folder = await mkdtemp(path.join(tmpdir(), "linktrack-alerts-"));
const backupFile = path.join(folder, "last-backup");

// Mailpit stands in for the instance mailer. Set before the first env() read.
Object.assign(process.env, {
  SYSTEM_SMTP_HOST: MAILPIT_SMTP_HOST,
  SYSTEM_SMTP_PORT: String(MAILPIT_SMTP_PORT),
  SYSTEM_SMTP_SECURITY: "none",
  SYSTEM_SMTP_USERNAME: "accounts@example.com",
  SYSTEM_SMTP_PASSWORD: "mailpit-accepts-any-password",
  SYSTEM_MAIL_FROM: "accounts@example.com",
  BACKUP_STATUS_FILE: backupFile,
  UPLOADS_DIR: folder,
});

const { systemHealth } = await import("./system-health");
const { alertSettings, checkServerAlerts, readServer, readWebsite, sendTestAlert } =
  await import("./server-alerts");

vi.setConfig({ testTimeout: 30_000 });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = new Date("2026-12-19T12:00:00Z");
const at = (minutes: number) => new Date(START.getTime() + minutes * MINUTE);

const created: string[] = [];
const caught: string[] = [];

async function createAdmin(over: Partial<typeof user.$inferInsert> = {}) {
  const email = `admin-${randomUUID()}@example.com`;
  const [row] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email, emailVerified: true, platformRole: "admin", ...over })
    .returning({ id: user.id });
  if (!row) throw new Error("user insert returned no row");
  created.push(row.id);
  return { id: row.id, email };
}

/** A mailer that only remembers what it was given. */
function fakeMailer(outcome: SystemEmailOutcome = { kind: "sent" }) {
  const sent: { to: string; subject: string }[] = [];
  const send: typeof sendSystemEmail = async (to, { subject }) => {
    // Slow enough for a second process to look at the same moment.
    await new Promise((resolve) => setTimeout(resolve, 20));
    sent.push({ to: to.address, subject });
    return outcome;
  };
  return { sent, send };
}

const BACKUP: ServerProblem = { kind: "backup", finishedAt: null };
const SENDING: ServerProblem = { kind: "sending", lastHeartbeat: null, stuckSince: null };
const sees =
  (signal: AlertReading["signal"], problem: ServerProblem = SENDING) =>
  async () => [{ signal, problem }];

beforeEach(async () => {
  await db().delete(serverAlert);
  // Admins of other suites would be told too.
  await db().update(user).set({ platformRole: null }).where(eq(user.platformRole, "admin"));
});

afterEach(async () => {
  if (created.length > 0) {
    await db()
      .delete(user)
      .where(inArray(user.id, created.splice(0)));
  }
});

afterAll(async () => {
  await deleteMessages(caught);
  await rm(folder, { recursive: true, force: true });
});

describe("checkServerAlerts", () => {
  it("sends one email when a problem starts and one when it is over", async () => {
    const admin = await createAdmin();
    const { sent, send } = fakeMailer();
    for (let minute = 0; minute <= 300; minute += 5) {
      await checkServerAlerts(at(minute), sees("broken"), { send });
    }
    expect(sent).toEqual([{ to: admin.email, subject: "LinkTrack: emails are not going out" }]);
    for (let minute = 305; minute <= 600; minute += 5) {
      await checkServerAlerts(at(minute), sees("fine"), { send });
    }
    expect(sent.map(({ subject }) => subject)).toEqual([
      "LinkTrack: emails are not going out",
      "LinkTrack: emails go out again",
    ]);
  });

  it("sends each email once when several web processes check at the same moment", async () => {
    await createAdmin();
    const { sent, send } = fakeMailer();
    const all = (minute: number, signal: AlertReading["signal"]) =>
      Promise.all(
        Array.from({ length: 5 }, () => checkServerAlerts(at(minute), sees(signal), { send })),
      );
    await all(0, "broken");
    await all(5, "broken");
    expect(sent).toHaveLength(1);
    await all(10, "fine");
    await all(25, "fine");
    expect(sent).toHaveLength(2);
    await all(30, "fine");
    expect(sent).toHaveLength(2);
  });

  it("sends nothing for an update that stops the site for a few minutes", async () => {
    await createAdmin();
    const { sent, send } = fakeMailer();
    const website: ServerProblem = { kind: "website" };
    await checkServerAlerts(at(0), sees("broken", website), { send });
    await checkServerAlerts(at(5), sees("broken", website), { send });
    await checkServerAlerts(at(10 - 2), sees("fine", website), { send });
    await checkServerAlerts(at(15), sees("broken", website), { send });
    expect(sent).toEqual([]);
  });

  it("tries again an hour later when the mailer failed, and not at every check", async () => {
    await createAdmin();
    const broken = fakeMailer({ kind: "not_sent", code: "unreachable", retryable: true });
    for (let minute = 0; minute <= 60; minute += 5) {
      await checkServerAlerts(at(minute), sees("broken"), { send: broken.send });
    }
    expect(broken.sent).toHaveLength(1);
    const works = fakeMailer();
    await checkServerAlerts(at(65), sees("broken"), { send: works.send });
    await checkServerAlerts(at(130), sees("broken"), { send: works.send });
    expect(works.sent).toHaveLength(1);
  });

  it("emails only admins who are in use, confirmed and want it", async () => {
    const admin = await createAdmin();
    const second = await createAdmin();
    const off = await createAdmin();
    await setAlertsWanted(off.id, false);
    await createAdmin({ emailVerified: false });
    await createAdmin({ suspendedAt: START });
    await createAdmin({ platformRole: null });
    const { sent, send } = fakeMailer();
    await checkServerAlerts(at(0), sees("broken"), { send });
    await checkServerAlerts(at(5), sees("broken"), { send });
    expect(sent.map(({ to }) => to).sort()).toEqual([admin.email, second.email].sort());

    expect(await alertSettings(off.id)).toMatchObject({
      mailer: true,
      email: off.email,
      wanted: false,
      others: expect.arrayContaining([admin.email, second.email]),
    });
  });

  it("looks at nothing when nobody wants the emails or there is no mailer", async () => {
    const read = vi.fn(sees("broken"));
    await checkServerAlerts(at(0), read);
    expect(read).not.toHaveBeenCalled();

    const admin = await createAdmin();
    // env() is read once per process, so the mailer is taken away there.
    const host = env().SYSTEM_SMTP_HOST;
    env().SYSTEM_SMTP_HOST = undefined;
    try {
      await checkServerAlerts(at(0), read);
      expect(read).not.toHaveBeenCalled();
      expect(await sendTestAlert(admin.id)).toEqual({ ok: false, code: "no_mailer" });
      expect(await alertSettings(admin.id)).toMatchObject({ mailer: false });
    } finally {
      env().SYSTEM_SMTP_HOST = host;
    }
  });

  it("delivers a real email", async () => {
    const admin = await createAdmin();
    await checkServerAlerts(at(0), sees("broken", BACKUP));
    await checkServerAlerts(at(60), sees("broken", BACKUP));
    await checkServerAlerts(at(65), sees("broken", BACKUP));
    // waitForMessage fails when more than one message matches.
    const message = await waitForMessage(`to:"${admin.email}"`);
    caught.push(message.id);
    expect(message.headers.Subject).toEqual(["LinkTrack: the nightly backup is missing"]);
    expect(message.text).toContain("sudo ./scripts/server/backup.sh");
    expect(message.text).toContain("/admin/health");
  });
});

describe("sendTestAlert", () => {
  it("emails only the admin who asked, also while alerts are off, and not without end", async () => {
    const admin = await createAdmin();
    await createAdmin();
    await setAlertsWanted(admin.id, false);
    const { sent, send } = fakeMailer();
    for (let i = 0; i < 5; i += 1) {
      expect(await sendTestAlert(admin.id, { send })).toEqual({ ok: true });
    }
    expect(await sendTestAlert(admin.id, { send })).toEqual({ ok: false, code: "too_many" });
    expect(sent).toEqual(
      Array(5).fill({ to: admin.email, subject: "LinkTrack: this is a test alert" }),
    );
    const unconfirmed = await createAdmin({ emailVerified: false });
    expect(await sendTestAlert(unconfirmed.id, { send })).toEqual({
      ok: false,
      code: "not_confirmed",
    });
  });
});

describe("the backup line on the health screen", () => {
  const written = async (text: string) => {
    await writeFile(backupFile, text);
    const now = new Date();
    return (await systemHealth(now)).find(({ key }) => key === "backup");
  };

  it("says whether the last backup also left the server", async () => {
    expect(await written("2026-12-25T03:31:00Z\noff-site: google-cloud\n")).toEqual({
      key: "backup",
      status: "ok",
      value: { newestAt: expect.any(String), copy: "offsite" },
    });
    expect(await written("2026-12-25T03:31:00Z\noff-site: none\n")).toMatchObject({
      status: "warn",
      value: { copy: "server_only" },
    });
  });

  it("says nothing about a copy when the file is from an earlier version", async () => {
    expect(await written("2026-12-25T03:31:00Z\n")).toEqual({
      key: "backup",
      status: "ok",
      value: { newestAt: expect.any(String) },
    });
  });

  it("does not email about backups that are only on this server", async () => {
    await written("2026-12-25T03:31:00Z\noff-site: none\n");
    const backup = (await readServer(new Date())).find(({ problem }) => problem.kind === "backup");
    expect(backup?.signal).toBe("fine");
  });
});

describe("readServer", () => {
  const backupNow = async (now: Date) =>
    (await readServer(now)).find(({ problem }) => problem.kind === "backup");

  it("reads when the last backup finished from the file backup.sh writes", async () => {
    await createAdmin({ createdAt: new Date(START.getTime() - 100 * HOUR) });
    await rm(backupFile, { force: true });
    expect(await backupNow(START)).toEqual({ signal: "broken", problem: BACKUP });

    await writeFile(backupFile, "2026-12-19T03:31:00Z\n");
    const finishedAt = new Date("2026-12-19T03:31:00Z");
    await utimes(backupFile, finishedAt, finishedAt);
    expect(await backupNow(START)).toEqual({
      signal: "fine",
      problem: { kind: "backup", finishedAt },
    });
    expect((await backupNow(at(24 * 60)))?.signal).toBe("broken");
  });

  it("reads the disk and the worker", async () => {
    const readings = await readServer(new Date());
    expect(readings.map(({ problem }) => problem.kind)).toEqual(["backup", "disk", "sending"]);
    expect(readings[1]?.problem).toMatchObject({
      freeBytes: expect.any(Number),
      totalBytes: expect.any(Number),
    });
  });
});

describe("sendingState", () => {
  it("sees a stopped worker and a stuck queue, but not an email that waits for its time", async () => {
    const boss = new PgBoss({
      connectionString: process.env.DATABASE_URL ?? "",
      schedule: false,
      supervise: false,
    });
    await boss.start();
    try {
      for (const queue of [HEALTH_QUEUE, EMAIL_SWEEP_QUEUE, EMAIL_DISPATCH_QUEUE]) {
        await boss.createQueue(queue);
        await boss.deleteAllJobs(queue);
      }
      expect(await sendingState(new Date())).toEqual({ lastHeartbeat: null, onTimeAt: null });

      for (const queue of [HEALTH_QUEUE, EMAIL_SWEEP_QUEUE]) {
        await boss.send(queue, {});
        const [job] = await boss.fetch(queue);
        await boss.complete(queue, job?.id ?? "");
      }
      const now = new Date();
      await boss.send(EMAIL_DISPATCH_QUEUE, {}, { startAfter: new Date(now.getTime() + HOUR) });
      const working = await sendingState(now);
      expect(working.lastHeartbeat?.getTime()).toBeGreaterThan(now.getTime() - MINUTE);
      expect(working.onTimeAt?.getTime()).toBeGreaterThan(now.getTime() - MINUTE);

      // Its time came 40 minutes ago, and no worker has taken it.
      const stuck = await sendingState(new Date(now.getTime() + 100 * MINUTE));
      expect(stuck.onTimeAt?.getTime()).toBeLessThanOrEqual(now.getTime() + HOUR);
    } finally {
      await boss.stop({ graceful: false });
      await db().execute(sql`drop schema if exists pgboss cascade`);
    }
  });
});

describe("readWebsite", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  it("tells a website that answers from one that does not", async () => {
    let status = 200;
    server = createServer((_, response) => response.writeHead(status).end("{}"));
    await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health`;
    const signal = async (runningForMs = HOUR) => (await readWebsite(url, runningForMs))[0]?.signal;

    expect(await signal()).toBe("fine");
    status = 503;
    expect(await signal()).toBe("broken");
    // Right after an update the web app may still be starting.
    expect(await signal(5 * MINUTE)).toBeUndefined();

    server.closeAllConnections();
    await new Promise<void>((done) => server?.close(() => done()));
    server = undefined;
    expect(await signal()).toBe("broken");
  });

  it("looks at nothing when the worker does not know the address", async () => {
    expect(await readWebsite(undefined, HOUR)).toEqual([]);
  });
});
