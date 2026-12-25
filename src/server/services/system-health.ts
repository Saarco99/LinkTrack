import "server-only";
import { readFile, stat, statfs } from "node:fs/promises";
import { count, ne, sql } from "drizzle-orm";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { db } from "@/server/db/client";
import { channelAccount } from "@/server/db/schema";
import {
  backupStatus,
  diskStatus,
  licenceStatus,
  offsiteCopy,
  sendingStatus,
  workerStatus,
  type HealthStatus,
  type SendingState,
} from "@/server/domain/health-status";
import { servedBytesSince } from "@/server/repositories/traffic";
import { EMAIL_DISPATCH_QUEUE, EMAIL_SWEEP_QUEUE } from "@/server/jobs/email";
import { HEALTH_QUEUE } from "@/server/jobs/health";
import { licenceStanding } from "./licence";
import { countUsers } from "./workspaces";

const log = logger.child({ component: "system-health" });

export type HealthKey =
  | "database"
  | "migrations"
  | "worker"
  | "jobs_failed"
  | "disk"
  | "audio_served"
  | "mail_accounts"
  | "backup"
  | "version"
  | "licence";

export interface HealthLine {
  key: HealthKey;
  status: HealthStatus | "hidden";
  value: Record<string, string | number>;
}

const DAY = 86_400_000;

/** pg-boss creates its schema when the worker first starts. */
async function hasJobs(): Promise<boolean> {
  const exists = await db().execute<{ ok: boolean }>(
    sql`select to_regclass('pgboss.job') is not null as ok`,
  );
  return exists.rows[0]?.ok === true;
}

async function failedJobs(since: Date): Promise<number> {
  if (!(await hasJobs())) return 0;
  const result = await db().execute<{ failed: number }>(sql`
    select count(*)::int as failed from pgboss.job
    where state = 'failed' and completed_on >= ${since}
  `);
  return result.rows[0]?.failed ?? 0;
}

const asDate = (value: Date | string | null | undefined) => (value ? new Date(value) : null);

/** Whether the worker is alive and takes the email jobs when they are due. */
export async function sendingState(now: Date): Promise<SendingState> {
  if (!(await hasJobs())) return { lastHeartbeat: null, onTimeAt: null };
  // An email job that waits for pace, a daily cap or a morning slot has its
  // start in the future, so one whose start has passed is really late.
  const result = await db().execute<Record<"heartbeat" | "on_time", Date | string | null>>(sql`
    select
      (select max(completed_on) from pgboss.job
        where name = ${HEALTH_QUEUE} and state = 'completed') as heartbeat,
      least(
        (select max(completed_on) from pgboss.job
          where name = ${EMAIL_SWEEP_QUEUE} and state = 'completed'),
        (select min(start_after) from pgboss.job
          where name = ${EMAIL_DISPATCH_QUEUE} and state in ('created', 'retry')
            and start_after <= ${now})
      ) as on_time
  `);
  const row = result.rows[0];
  return { lastHeartbeat: asDate(row?.heartbeat), onTimeAt: asDate(row?.on_time) };
}

/**
 * When scripts/server/backup.sh last finished: the time it wrote its status
 * file. Null when no backup has finished yet, undefined when this server does
 * not say (no such file is set, or it cannot be read).
 */
export async function lastBackup(): Promise<Date | null | undefined> {
  const file = env().BACKUP_STATUS_FILE;
  if (!file) return undefined;
  try {
    return (await stat(file)).mtime;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    log.warn("cannot read the backup status file", { error });
    return undefined;
  }
}

/** Whether that backup was also copied off the server; undefined when unknown. */
async function lastBackupOffsite(): Promise<boolean | undefined> {
  const file = env().BACKUP_STATUS_FILE;
  if (!file) return undefined;
  return offsiteCopy(await readFile(file, "utf8").catch(() => ""));
}

export interface DiskSpace {
  totalBytes: number;
  freeBytes: number;
  usedRatio: number;
}

/** The disk with the uploads, which on a one-server setup also holds the database. */
export async function uploadsDisk(): Promise<DiskSpace> {
  const disk = await statfs(env().UPLOADS_DIR);
  const totalBytes = disk.blocks * disk.bsize;
  const freeBytes = disk.bavail * disk.bsize;
  return { totalBytes, freeBytes, usedRatio: totalBytes > 0 ? 1 - freeBytes / totalBytes : 0 };
}

/** Whether the copy is licensed (ADR 0005); the licence itself is never shown. */
async function licenceLine(now: Date): Promise<HealthLine> {
  const standing = licenceStanding(now);
  const accounts = await countUsers();
  const state = standing.mode === "licensed" ? "licensed" : standing.reason;
  const value: Record<string, string | number> = { state, accounts };
  if (standing.mode === "licensed") {
    value.licensee = standing.licence.licensee;
    if (standing.licence.expiresAt) value.expiresAt = standing.licence.expiresAt;
  }
  return { key: "licence", status: licenceStatus(state, accounts), value };
}

async function backupLine(now: Date): Promise<HealthLine> {
  const finishedAt = await lastBackup();
  if (finishedAt === undefined) return { key: "backup", status: "hidden", value: {} };
  if (finishedAt === null) return { key: "backup", status: backupStatus(null, now), value: {} };
  const offsite = await lastBackupOffsite();
  return {
    key: "backup",
    status: backupStatus(finishedAt, now, offsite),
    value: {
      newestAt: finishedAt.toISOString(),
      ...(offsite === undefined ? {} : { copy: offsite ? "offsite" : "server_only" }),
    },
  };
}

async function workerLine(now: Date): Promise<HealthLine> {
  const { lastHeartbeat, onTimeAt } = await sendingState(now);
  const late = onTimeAt !== null && workerStatus(onTimeAt, now) !== "ok";
  return {
    key: "worker",
    status: sendingStatus({ lastHeartbeat, onTimeAt }, now),
    value: {
      ...(lastHeartbeat ? { lastHeartbeatAt: lastHeartbeat.toISOString() } : {}),
      ...(late ? { waitingSince: onTimeAt.toISOString() } : {}),
    },
  };
}

async function diskLine(): Promise<HealthLine> {
  try {
    const { totalBytes, freeBytes, usedRatio } = await uploadsDisk();
    return { key: "disk", status: diskStatus(usedRatio), value: { totalBytes, freeBytes } };
  } catch (error) {
    log.warn("cannot read the uploads disk", { error });
    return { key: "disk", status: "bad", value: {} };
  }
}

/** The admin health screen: one line per part of the system, counts only. */
export async function systemHealth(now: Date): Promise<HealthLine[]> {
  const started = Date.now();
  const size = await db().execute<{ bytes: string }>(
    sql`select pg_database_size(current_database())::bigint as bytes`,
  );
  const latencyMs = Date.now() - started;

  const migrations = await db().execute<{ applied: number; last: string | null }>(sql`
    select count(*)::int as applied, max(created_at)::text as last
    from drizzle.__drizzle_migrations
  `);
  const failed24h = await failedJobs(new Date(now.getTime() - DAY));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const served = await servedBytesSince(monthStart);
  const [accounts] = await db()
    .select({ failing: count() })
    .from(channelAccount)
    .where(ne(channelAccount.status, "active"));

  const failing = accounts?.failing ?? 0;
  return [
    {
      key: "database",
      status: "ok",
      value: { latencyMs, sizeBytes: Number(size.rows[0]?.bytes ?? 0) },
    },
    {
      key: "migrations",
      status: "ok",
      value: { applied: migrations.rows[0]?.applied ?? 0 },
    },
    await workerLine(now),
    {
      key: "jobs_failed",
      status: failed24h === 0 ? "ok" : "warn",
      value: { count: failed24h },
    },
    await diskLine(),
    {
      key: "audio_served",
      status: "ok",
      value: {
        totalBytes: served.total,
        ...Object.fromEntries(
          served.top.flatMap((row, index) => [
            [`top${index + 1}Name`, row.workspaceName],
            [`top${index + 1}Bytes`, row.bytes],
          ]),
        ),
      },
    },
    { key: "mail_accounts", status: failing === 0 ? "ok" : "warn", value: { failing } },
    await backupLine(now),
    { key: "version", status: "ok", value: { version: env().APP_VERSION ?? "unknown" } },
    await licenceLine(now),
  ];
}
