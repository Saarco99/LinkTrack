import "server-only";
import { and, asc, eq, isNotNull, isNull, lte, min, or } from "drizzle-orm";
import { db } from "@/server/db/client";
import { serverAlert, user } from "@/server/db/schema";
import { ALERT_RETRY_MS, type AlertKind, type AlertState } from "@/server/domain/server-alerts";

export interface AlertAdmin {
  userId: string;
  name: string;
  email: string;
  /** Alerts go only to an address its owner has confirmed. */
  confirmed: boolean;
  /** Whether this admin wants them. */
  wanted: boolean;
}

/** The site admins whose accounts are in use, oldest first. */
export async function listAlertAdmins(): Promise<AlertAdmin[]> {
  return db()
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      confirmed: user.emailVerified,
      wanted: user.serverAlerts,
    })
    .from(user)
    .where(and(eq(user.platformRole, "admin"), isNull(user.suspendedAt)))
    .orderBy(asc(user.createdAt), asc(user.id));
}

export async function setAlertsWanted(userId: string, wanted: boolean): Promise<void> {
  await db().update(user).set({ serverAlerts: wanted }).where(eq(user.id, userId));
}

/** When this server got its first account, or null while it has none. */
export async function firstAccountAt(): Promise<Date | null> {
  const [row] = await db()
    .select({ at: min(user.createdAt) })
    .from(user);
  return row?.at ?? null;
}

export async function getAlertState(kind: AlertKind): Promise<AlertState | null> {
  const [row] = await db().select().from(serverAlert).where(eq(serverAlert.kind, kind));
  return row ?? null;
}

const NO_PROBLEM = { since: null, reportedAt: null, fineSince: null, lastAttemptAt: null } as const;

export async function rememberProblem(kind: AlertKind, now: Date): Promise<void> {
  await db()
    .insert(serverAlert)
    .values({ kind, since: now })
    .onConflictDoUpdate({
      target: serverAlert.kind,
      set: { since: now },
      setWhere: isNull(serverAlert.since),
    });
}

/** Drops a problem nobody was told about. */
export async function forgetProblem(kind: AlertKind): Promise<void> {
  await db()
    .update(serverAlert)
    .set(NO_PROBLEM)
    .where(and(eq(serverAlert.kind, kind), isNull(serverAlert.reportedAt)));
}

export async function setFineSince(kind: AlertKind, at: Date | null): Promise<void> {
  await db().update(serverAlert).set({ fineSince: at }).where(eq(serverAlert.kind, kind));
}

/**
 * Takes the right to send one email now, in one statement: when two processes
 * check at the same moment, only one of them sends.
 */
export async function claimAlertEmail(
  kind: AlertKind,
  email: "problem" | "all_clear",
  now: Date,
): Promise<boolean> {
  const rows = await db()
    .update(serverAlert)
    .set({ lastAttemptAt: now })
    .where(
      and(
        eq(serverAlert.kind, kind),
        isNotNull(serverAlert.since),
        email === "problem" ? isNull(serverAlert.reportedAt) : isNotNull(serverAlert.reportedAt),
        or(
          isNull(serverAlert.lastAttemptAt),
          lte(serverAlert.lastAttemptAt, new Date(now.getTime() - ALERT_RETRY_MS)),
        ),
      ),
    )
    .returning({ kind: serverAlert.kind });
  return rows.length > 0;
}

export async function markReported(kind: AlertKind, now: Date): Promise<void> {
  await db()
    .update(serverAlert)
    .set({ reportedAt: now, lastAttemptAt: null })
    .where(eq(serverAlert.kind, kind));
}

export async function markCleared(kind: AlertKind, now: Date): Promise<void> {
  await db()
    .update(serverAlert)
    .set({ ...NO_PROBLEM, clearedAt: now })
    .where(eq(serverAlert.kind, kind));
}
