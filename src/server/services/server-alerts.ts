import "server-only";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { workerStatus } from "@/server/domain/health-status";
import {
  ALERT_CHECK_EVERY_MS,
  alertStep,
  backupSignal,
  cameBack,
  diskSignal,
  sendingSignal,
  type AlertKind,
  type AlertSignal,
} from "@/server/domain/server-alerts";
import { takeTestAlertAllowance } from "@/server/repositories/account-email-limit";
import {
  claimAlertEmail,
  firstAccountAt,
  forgetProblem,
  getAlertState,
  listAlertAdmins,
  markCleared,
  markReported,
  rememberProblem,
  setFineSince,
  type AlertAdmin,
} from "@/server/repositories/server-alerts";
import {
  composeAllClear,
  composeServerAlert,
  composeTestAlert,
  type AlertRecipient,
  type ServerProblem,
} from "./server-alert-email";
import { lastBackup, sendingState, uploadsDisk } from "./system-health";
import { sendSystemEmail, systemMailEnabled } from "./system-mail";

/*
 * Tells the site admins by email when the server has a problem. Nothing can
 * report its own death, so the two processes watch each other: the web app
 * looks at the backups, the disk and the worker, and the worker looks at the
 * web app. Both need the database (who to tell, who was told) and the instance
 * mailer, so nobody is told when those, or the whole server, are down.
 */

const log = logger.child({ component: "server-alerts" });

export interface AlertReading {
  signal: AlertSignal;
  problem: ServerProblem;
}

type Reader = (now: Date) => Promise<AlertReading[]>;

/** What the web app looks at. A part that cannot be read is left out, not reported. */
export const readServer: Reader = async (now) => {
  const readings: AlertReading[] = [];
  const add = async (kind: AlertKind, read: () => Promise<AlertReading | null>) => {
    try {
      const reading = await read();
      if (reading) readings.push(reading);
    } catch (error) {
      log.warn("could not check a part of the server", { kind, error });
    }
  };
  await add("backup", async () => {
    const finishedAt = await lastBackup();
    if (finishedAt === undefined) return null;
    const signal = backupSignal(finishedAt, (await firstAccountAt()) ?? now, now);
    return { signal, problem: { kind: "backup", finishedAt } };
  });
  await add("disk", async () => {
    const { freeBytes, totalBytes, usedRatio } = await uploadsDisk();
    return { signal: diskSignal(usedRatio), problem: { kind: "disk", freeBytes, totalBytes } };
  });
  await add("sending", async () => {
    const state = await sendingState(now);
    const alive = workerStatus(state.lastHeartbeat, now) !== "bad";
    return {
      signal: sendingSignal(state, now),
      problem: {
        kind: "sending",
        lastHeartbeat: state.lastHeartbeat,
        stuckSince: alive ? state.onTimeAt : null,
      },
    };
  });
  return readings;
};

const WEBSITE_TIMEOUT_MS = 10_000;
/** After an update both start together, and the web app may take longer. */
const WEBSITE_GRACE_MS = 10 * 60_000;

async function websiteAnswers(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(WEBSITE_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/** What the worker looks at. `runningForMs` is how long this worker has been up. */
export async function readWebsite(
  url: string | undefined = env().WEB_HEALTH_URL,
  runningForMs: number = process.uptime() * 1000,
): Promise<AlertReading[]> {
  if (!url) return [];
  const answers = await websiteAnswers(url);
  if (!answers && runningForMs < WEBSITE_GRACE_MS) return [];
  return [{ signal: answers ? "fine" : "broken", problem: { kind: "website" } }];
}

interface AlertDeps {
  send?: typeof sendSystemEmail;
}

const getsAlerts = (admin: AlertAdmin) => admin.confirmed && admin.wanted;

/** True when at least one admin was told, or may have been. */
async function emailAdmins(
  admins: AlertAdmin[],
  compose: (to: AlertRecipient) => { subject: string; body: string },
  send: typeof sendSystemEmail = sendSystemEmail,
): Promise<boolean> {
  const appUrl = env().APP_URL;
  let told = false;
  for (const { email: address, name } of admins) {
    const outcome = await send({ address, name }, compose({ appUrl, name }), "serverAlert");
    if (outcome.kind === "sent" || outcome.kind === "unknown") told = true;
  }
  return told;
}

/** One look at the server: emails what is new, and remembers it across restarts. */
export async function checkServerAlerts(
  now: Date,
  read: Reader,
  deps: AlertDeps = {},
): Promise<void> {
  if (!systemMailEnabled()) return;
  const admins = (await listAlertAdmins()).filter(getsAlerts);
  if (admins.length === 0) return;

  for (const { signal, problem } of await read(now)) {
    const { kind } = problem;
    const state = await getAlertState(kind);
    switch (alertStep(kind, state, signal, now)) {
      case "nothing":
        break;
      case "remember":
        await rememberProblem(kind, now);
        break;
      case "forget":
        await forgetProblem(kind);
        break;
      case "remember_fine":
        await setFineSince(kind, now);
        break;
      case "still_broken":
        await setFineSince(kind, null);
        break;
      case "report": {
        if (!state?.since || !(await claimAlertEmail(kind, "problem", now))) break;
        log.warn("the server has a problem", { kind });
        const about = { since: state.since, cameBack: cameBack(state) };
        if (await emailAdmins(admins, (to) => composeServerAlert(problem, about, to), deps.send)) {
          await markReported(kind, now);
        }
        break;
      }
      case "all_clear":
        if (!(await claimAlertEmail(kind, "all_clear", now))) break;
        log.info("a problem with the server is over", { kind });
        if (await emailAdmins(admins, (to) => composeAllClear(kind, to), deps.send)) {
          await markCleared(kind, now);
        }
        break;
    }
  }
}

/** The web app's checks, every 5 minutes for as long as it runs. */
export function startServerAlertChecks(): void {
  processState("server-alerts", () => {
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        await checkServerAlerts(new Date(), readServer);
      } catch (error) {
        log.warn("could not check the server", { error });
      } finally {
        running = false;
      }
    };
    // Not at once: after an update the worker starts at the same moment.
    return setInterval(() => void run(), ALERT_CHECK_EVERY_MS).unref();
  });
}

export interface AlertSettings {
  /** Whether this server can send email at all. */
  mailer: boolean;
  /** The address of the admin who looks, and whether alerts go to it. */
  email: string;
  confirmed: boolean;
  wanted: boolean;
  /** Other admins who get them. */
  others: string[];
}

export async function alertSettings(userId: string): Promise<AlertSettings | null> {
  const admins = await listAlertAdmins();
  const me = admins.find((admin) => admin.userId === userId);
  if (!me) return null;
  const others = admins.filter((admin) => admin !== me && getsAlerts(admin));
  return {
    mailer: systemMailEnabled(),
    email: me.email,
    confirmed: me.confirmed,
    wanted: me.wanted,
    others: others.map((admin) => admin.email),
  };
}

export type TestAlertResult =
  { ok: true } | { ok: false; code: "no_mailer" | "not_confirmed" | "too_many" | "not_sent" };

/** Sends one admin a harmless email the way a real alert goes, also while theirs are off. */
export async function sendTestAlert(
  userId: string,
  deps: AlertDeps = {},
): Promise<TestAlertResult> {
  if (!systemMailEnabled()) return { ok: false, code: "no_mailer" };
  const me = (await listAlertAdmins()).find((admin) => admin.userId === userId);
  if (!me?.confirmed) return { ok: false, code: "not_confirmed" };
  if (!(await takeTestAlertAllowance(userId))) return { ok: false, code: "too_many" };
  return (await emailAdmins([me], composeTestAlert, deps.send))
    ? { ok: true }
    : { ok: false, code: "not_sent" };
}
