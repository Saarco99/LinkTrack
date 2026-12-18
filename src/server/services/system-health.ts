import "server-only";
import { stat, statfs } from "node:fs/promises";
import { count, ne, sql } from "drizzle-orm";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { db } from "@/server/db/client";
import { channelAccount } from "@/server/db/schema";
import {
  backupStatus,
  diskStatus,
  workerStatus,
  type HealthStatus,
} from "@/server/domain/health-status";
import { servedBytesSince } from "@/server/repositories/traffic";
import { HEALTH_QUEUE } from "@/server/jobs/health";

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
  | "version";

export interface HealthLine {
  key: HealthKey;
  status: HealthStatus | "hidden";
  value: Record<string, string | number>;
}

const DAY = 86_400_000;

async function pgBossJobs(now: Date) {
  // pg-boss creates its schema when the worker first starts.
  const exists = await db().execute<{ ok: boolean }>(
    sql`select to_regclass('pgboss.job') is not null as ok`,
  );
  if (!exists.rows[0]?.ok) return { lastHeartbeat: null, failed24h: 0 };
  const result = await db().execute<{ last: Date | string | null; failed: number }>(sql`
    select
      (select max(completed_on) from pgboss.job
        where name = ${HEALTH_QUEUE} and state = 'completed') as last,
      (select count(*)::int from pgboss.job
        where state = 'failed' and completed_on >= ${new Date(now.getTime() - DAY)}) as failed
  `);
  const row = result.rows[0];
  return {
    lastHeartbeat: row?.last ? new Date(row.last) : null,
    failed24h: row?.failed ?? 0,
  };
}

async function backupLine(now: Date): Promise<HealthLine> {
  const file = env().BACKUP_STATUS_FILE;
  if (!file) return { key: "backup", status: "hidden", value: {} };
  try {
    const finishedAt = (await stat(file)).mtime;
    return {
      key: "backup",
      status: backupStatus(finishedAt, now),
      value: { newestAt: finishedAt.toISOString() },
    };
  } catch (error) {
    // No file yet means no backup has finished since the server was set up.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { key: "backup", status: "bad", value: {} };
    }
    log.warn("cannot read the backup status file", { error });
    return { key: "backup", status: "hidden", value: {} };
  }
}

async function diskLine(): Promise<HealthLine> {
  try {
    const disk = await statfs(env().UPLOADS_DIR);
    const totalBytes = disk.blocks * disk.bsize;
    const freeBytes = disk.bavail * disk.bsize;
    const usedRatio = totalBytes > 0 ? 1 - freeBytes / totalBytes : 0;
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
  const jobs = await pgBossJobs(now);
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
    {
      key: "worker",
      status: workerStatus(jobs.lastHeartbeat, now),
      value: jobs.lastHeartbeat ? { lastHeartbeatAt: jobs.lastHeartbeat.toISOString() } : {},
    },
    {
      key: "jobs_failed",
      status: jobs.failed24h === 0 ? "ok" : "warn",
      value: { count: jobs.failed24h },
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
  ];
}
