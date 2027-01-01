import "server-only";
import { aliasedTable, and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  adminAuditEvent,
  artistPagePart,
  artistPicture,
  listeningLook,
  pushDevice,
  session,
  track,
  trackAudio,
  type AdminAuditAction,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { containsPattern } from "./contains";

export const ADMIN_PAGE_SIZE = 25;

export interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  createdAt: Date;
  lastSignInAt: Date | null;
  twoFactorEnabled: boolean;
  suspendedAt: Date | null;
  workspaceId: string | null;
  storageBytes: number;
}

export interface AdminUserDetail extends AdminUserRow {
  platformRole: string | null;
  suspendReason: string | null;
  activeSessions: number;
  /** Signed in somewhere, or a device still gets notifications after its sign-in ran out. */
  canBeSignedOut: boolean;
}

/** The user's own (oldest) workspace, as getActiveMembership picks it. */
const ownWorkspace = sql<string | null>`(
  select ${workspaceMember.workspaceId} from ${workspaceMember}
  where ${workspaceMember.userId} = ${user.id}
  order by ${workspaceMember.createdAt} limit 1
)`;

const storageOf = (workspaceId: SQL) => sql<string>`(
  coalesce((select sum(${trackAudio.sizeBytes}) from ${trackAudio} where ${trackAudio.workspaceId} = ${workspaceId}), 0)
  + coalesce((select sum(${artistPicture.sizeBytes}) from ${artistPicture} where ${artistPicture.workspaceId} = ${workspaceId}), 0)
  + coalesce((select sum(coalesce(${listeningLook.logoSizeBytes}, 0) + coalesce(${listeningLook.backdropSizeBytes}, 0)) from ${listeningLook} where ${listeningLook.workspaceId} = ${workspaceId}), 0)
  + coalesce((select sum(${artistPagePart.pictureSizeBytes}) from ${artistPagePart} where ${artistPagePart.workspaceId} = ${workspaceId}), 0)
)::bigint`;

/**
 * With its table: in a query of one table Drizzle leaves the names of tables
 * out, and inside a subquery "id" would be the id of that other table.
 */
const thisUser = sql`${user}.${sql.identifier(user.id.name)}`;

// Sessions are deleted at sign-out and expiry, so this is the newest one still known.
const lastSignIn = sql<Date | string | null>`(
  select max(${session.createdAt}) from ${session} where ${session.userId} = ${thisUser}
)`;

const rowColumns = {
  id: user.id,
  email: user.email,
  name: user.name,
  createdAt: user.createdAt,
  lastSignInAt: lastSignIn,
  twoFactorEnabled: user.twoFactorEnabled,
  suspendedAt: user.suspendedAt,
  workspaceId: ownWorkspace,
  storageBytes: storageOf(ownWorkspace),
};

type RawRow = {
  [K in keyof typeof rowColumns]: unknown;
};

function toRow(raw: RawRow): AdminUserRow {
  return {
    id: raw.id as string,
    email: raw.email as string,
    name: raw.name as string,
    createdAt: raw.createdAt as Date,
    lastSignInAt: raw.lastSignInAt ? new Date(raw.lastSignInAt as string) : null,
    twoFactorEnabled: raw.twoFactorEnabled === true,
    suspendedAt: (raw.suspendedAt as Date | null) ?? null,
    workspaceId: (raw.workspaceId as string | null) ?? null,
    storageBytes: Number(raw.storageBytes ?? 0),
  };
}

export async function searchUsers(input: {
  query?: string;
  page: number;
}): Promise<{ rows: AdminUserRow[]; hasMore: boolean }> {
  const query = input.query?.trim();
  const where = query
    ? or(ilike(user.email, containsPattern(query)), ilike(user.name, containsPattern(query)))
    : undefined;
  const raw = await db()
    .select(rowColumns)
    .from(user)
    .where(where)
    .orderBy(desc(user.createdAt), user.id)
    .limit(ADMIN_PAGE_SIZE + 1)
    .offset((input.page - 1) * ADMIN_PAGE_SIZE);
  return {
    rows: raw.slice(0, ADMIN_PAGE_SIZE).map(toRow),
    hasMore: raw.length > ADMIN_PAGE_SIZE,
  };
}

export async function getUserForAdmin(userId: string): Promise<AdminUserDetail | null> {
  const [raw] = await db()
    .select({
      ...rowColumns,
      platformRole: user.platformRole,
      suspendReason: user.suspendReason,
      activeSessions: sql<number>`(
        select count(*)::int from ${session}
        where ${session.userId} = ${thisUser} and ${session.expiresAt} > now()
      )`,
      hasDevice: sql<boolean>`exists(
        select 1 from ${pushDevice} where ${pushDevice.userId} = ${thisUser}
      )`,
    })
    .from(user)
    .where(eq(user.id, userId));
  if (!raw) return null;
  return {
    ...toRow(raw),
    platformRole: raw.platformRole,
    suspendReason: raw.suspendReason,
    activeSessions: Number(raw.activeSessions ?? 0),
    canBeSignedOut: Number(raw.activeSessions ?? 0) > 0 || raw.hasDevice,
  };
}

export interface AdminAuditRow {
  id: string;
  createdAt: Date;
  action: AdminAuditAction;
  actorEmail: string | null;
  targetType: string;
  targetId: string | null;
  targetEmail: string | null;
  /** The track an action in the pool was about, as it is called now. */
  trackTitle: string | null;
  /** The artist page an action was about, under the address it had then. */
  pageAddress: string | null;
  /** What a tester tries since then, with commas; null for other actions. */
  features: string | null;
  /** The plan that was given or taken back; null for other actions. */
  plan: string | null;
  /** The old and new plan settings, as stored; null for other actions. */
  changes: unknown;
  note: string | null;
}

export async function listAuditEvents(input: {
  actorUserId?: string;
  targetId?: string;
  page: number;
}): Promise<{ rows: AdminAuditRow[]; hasMore: boolean }> {
  const actor = aliasedTable(user, "actor");
  const target = aliasedTable(user, "target");
  const rows = await db()
    .select({
      id: adminAuditEvent.id,
      createdAt: adminAuditEvent.createdAt,
      action: adminAuditEvent.action,
      actorEmail: actor.email,
      targetType: adminAuditEvent.targetType,
      targetId: adminAuditEvent.targetId,
      targetEmail: target.email,
      trackTitle: track.title,
      pageAddress: sql<string | null>`${adminAuditEvent.details}->>'address'`,
      features: sql<string | null>`${adminAuditEvent.details}->>'features'`,
      plan: sql<string | null>`${adminAuditEvent.details}->>'plan'`,
      changes: sql<unknown>`${adminAuditEvent.details}->'changes'`,
      note: adminAuditEvent.note,
    })
    .from(adminAuditEvent)
    .leftJoin(actor, eq(actor.id, adminAuditEvent.actorUserId))
    .leftJoin(
      target,
      and(
        eq(adminAuditEvent.targetType, "user"),
        eq(sql`${target.id}::text`, adminAuditEvent.targetId),
      ),
    )
    .leftJoin(
      track,
      and(
        eq(adminAuditEvent.targetType, "track"),
        eq(sql`${track.id}::text`, adminAuditEvent.targetId),
      ),
    )
    .where(
      and(
        input.actorUserId ? eq(adminAuditEvent.actorUserId, input.actorUserId) : undefined,
        input.targetId ? eq(adminAuditEvent.targetId, input.targetId) : undefined,
      ),
    )
    .orderBy(desc(adminAuditEvent.createdAt), desc(adminAuditEvent.id))
    .limit(ADMIN_PAGE_SIZE + 1)
    .offset((input.page - 1) * ADMIN_PAGE_SIZE);
  return { rows: rows.slice(0, ADMIN_PAGE_SIZE), hasMore: rows.length > ADMIN_PAGE_SIZE };
}
