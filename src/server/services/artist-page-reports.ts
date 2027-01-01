import "server-only";
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { env } from "@/lib/env";
import { createRateLimiter } from "@/lib/rate-limit";
import { db } from "@/server/db/client";
import {
  artistPage,
  artistPageAddress,
  artistPageReport,
  artistProfile,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import { addressProblem } from "@/server/domain/artist-page/address";
import {
  DECIDED_KEPT_DAYS,
  REPORTS_A_PAGE_AND_DAY,
  REPORTS_A_VISITOR,
  WAITING_KEPT_DAYS,
  type PageReportInput,
  type PageReportReason,
} from "@/server/domain/artist-page/reports";
import { recordAdminAudit } from "@/server/repositories/admin-audit";
import { findPageByAddress, shownCondition } from "@/server/repositories/artist-pages";

/*
 * Reports about artist pages, and what an admin does about them (ADR-0010).
 * A decision is about the whole page, and answers every report that waits.
 */

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** In memory: an address on the internet is never written down. */
const visitors = createRateLimiter(REPORTS_A_VISITOR);

export type ReportablePage =
  { kind: "page"; workspaceId: string; name: string } | { kind: "moved"; address: string };

/** The page somebody wants to report. Null for everything a visitor would not find. */
export async function findReportablePage(
  address: string,
  now = new Date(),
): Promise<ReportablePage | null> {
  if (addressProblem(address) === "characters") return null;
  const found = await findPageByAddress(address, { mode: env().ARTIST_PAGES, now });
  if (!found) return null;
  if (found.address !== address) return { kind: "moved", address: found.address };
  return { kind: "page", workspaceId: found.workspaceId, name: found.name ?? `@${address}` };
}

/** Keeps a report. `visitor`: their address on the internet, only to count them. */
export async function reportPage(
  workspaceId: string,
  report: PageReportInput,
  visitor: string,
): Promise<"ok" | "gone" | "tooMany"> {
  if (!visitors.hit(visitor).allowed) return "tooMany";
  return db().transaction(async (tx) => {
    // Reports about one page take turns, so the day's number holds. An admin
    // who takes the page down right now answers this one too, or comes first.
    const [page] = await tx
      .select({ workspaceId: artistPage.workspaceId })
      .from(artistPage)
      .where(and(eq(artistPage.workspaceId, workspaceId), shownCondition(env().ARTIST_PAGES)))
      .for("no key update", { of: artistPage });
    if (!page) return "gone";
    const [today] = await tx
      .select({ value: count() })
      .from(artistPageReport)
      .where(
        and(
          eq(artistPageReport.workspaceId, workspaceId),
          gt(artistPageReport.createdAt, sql`now() - interval '1 day'`),
        ),
      );
    if ((today?.value ?? 0) >= REPORTS_A_PAGE_AND_DAY) return "tooMany";
    await tx.insert(artistPageReport).values({ workspaceId, ...report });
    return "ok";
  });
}

/** Forgets reports after their time, with the address somebody left for an answer. */
export async function deleteOldPageReports(now: Date): Promise<void> {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  await db()
    .delete(artistPageReport)
    .where(
      or(
        lte(artistPageReport.decidedAt, daysAgo(DECIDED_KEPT_DAYS)),
        lte(artistPageReport.createdAt, daysAgo(WAITING_KEPT_DAYS)),
      ),
    );
}

// Admin side: a view across every workspace, behind requireAdmin().

export interface ReportedPage {
  workspaceId: string;
  address: string;
  name: string;
  owner: { userId: string; email: string } | null;
  /** "shown": everybody can open it now. "hidden": nobody can, and not because of an admin. */
  state: "shown" | "hidden" | "takenDown";
  takenDownReason: string | null;
  openReports: number;
  reports: {
    id: string;
    reason: PageReportReason;
    words: string | null;
    email: string | null;
    decision: "taken_down" | "kept" | null;
    createdAt: Date;
  }[];
}

export const PAGE_REPORTS_PAGE_SIZE = 20;

/**
 * Pages with a report that waits, or those that were decided about. A page
 * that was taken down stays in the second list for as long as it is down, so
 * that it can be brought back after its reports are gone.
 */
export async function listReportedPages(input: {
  waiting: boolean;
  page: number;
}): Promise<{ pages: ReportedPage[]; hasMore: boolean }> {
  const openReports =
    sql<number>`count(${artistPageReport.id}) filter (where ${artistPageReport.decidedAt} is null)`.mapWith(
      Number,
    );
  const found = await db()
    .select({ workspaceId: artistPage.workspaceId, openReports })
    .from(artistPage)
    .leftJoin(artistPageReport, eq(artistPageReport.workspaceId, artistPage.workspaceId))
    .where(or(isNotNull(artistPageReport.id), isNotNull(artistPage.takenDownAt)))
    .groupBy(artistPage.workspaceId)
    .having(input.waiting ? sql`${openReports} > 0` : sql`${openReports} = 0`)
    .orderBy(
      input.waiting
        ? sql`max(${artistPageReport.createdAt}) filter (where ${artistPageReport.decidedAt} is null) desc`
        : sql`greatest(max(${artistPageReport.decidedAt}), ${artistPage.takenDownAt}) desc`,
      artistPage.workspaceId,
    )
    .limit(PAGE_REPORTS_PAGE_SIZE + 1)
    .offset((input.page - 1) * PAGE_REPORTS_PAGE_SIZE);
  const shown = found.slice(0, PAGE_REPORTS_PAGE_SIZE);
  if (shown.length === 0) return { pages: [], hasMore: false };
  const ids = shown.map((row) => row.workspaceId);
  const [details, reports] = await Promise.all([
    db()
      .selectDistinctOn([artistPage.workspaceId], {
        workspaceId: artistPage.workspaceId,
        address: artistPageAddress.address,
        name: sql<string>`coalesce(${artistProfile.displayName}, ${workspace.name})`,
        isShown: sql<boolean>`${shownCondition(env().ARTIST_PAGES)}`,
        takenDownReason: artistPage.takenDownReason,
        ownerId: user.id,
        ownerEmail: user.email,
      })
      .from(artistPage)
      .innerJoin(workspace, eq(workspace.id, artistPage.workspaceId))
      .innerJoin(
        artistPageAddress,
        and(
          eq(artistPageAddress.workspaceId, artistPage.workspaceId),
          isNull(artistPageAddress.replacedAt),
        ),
      )
      .leftJoin(artistProfile, eq(artistProfile.workspaceId, artistPage.workspaceId))
      .leftJoin(
        workspaceMember,
        and(
          eq(workspaceMember.workspaceId, artistPage.workspaceId),
          eq(workspaceMember.role, "owner"),
        ),
      )
      .leftJoin(user, eq(user.id, workspaceMember.userId))
      .where(inArray(artistPage.workspaceId, ids)),
    db()
      .select({
        workspaceId: artistPageReport.workspaceId,
        id: artistPageReport.id,
        reason: artistPageReport.reason,
        words: artistPageReport.words,
        email: artistPageReport.email,
        decision: artistPageReport.decision,
        createdAt: artistPageReport.createdAt,
      })
      .from(artistPageReport)
      .where(inArray(artistPageReport.workspaceId, ids))
      .orderBy(desc(artistPageReport.createdAt)),
  ]);
  return {
    hasMore: found.length > PAGE_REPORTS_PAGE_SIZE,
    pages: shown.flatMap(({ workspaceId, openReports: waiting }) => {
      const row = details.find((one) => one.workspaceId === workspaceId);
      if (!row) return [];
      const { address, name, takenDownReason, ownerId, ownerEmail } = row;
      return {
        workspaceId,
        address,
        name,
        owner: ownerId && ownerEmail ? { userId: ownerId, email: ownerEmail } : null,
        state: takenDownReason !== null ? "takenDown" : row.isShown ? "shown" : "hidden",
        takenDownReason,
        openReports: waiting,
        reports: reports.filter((one) => one.workspaceId === workspaceId),
      } as const;
    }),
  };
}

/** A page with its row locked: two admins, or an admin and a report, take turns. */
async function lockPage(tx: Transaction, workspaceId: string) {
  const [page] = await tx
    .select({ isDown: sql<boolean>`${artistPage.takenDownAt} is not null` })
    .from(artistPage)
    .where(eq(artistPage.workspaceId, workspaceId))
    .for("update");
  if (!page) return null;
  const [current] = await tx
    .select({ address: artistPageAddress.address })
    .from(artistPageAddress)
    .where(
      and(eq(artistPageAddress.workspaceId, workspaceId), isNull(artistPageAddress.replacedAt)),
    );
  return { ...page, address: current?.address ?? "" };
}

const setTakenDown = (tx: Transaction, workspaceId: string, reason: string | null) =>
  tx
    .update(artistPage)
    .set({
      takenDownAt: reason === null ? null : sql`now()`,
      takenDownReason: reason,
      // What the artist has open in the editor is still the newest.
      updatedAt: sql`${artistPage.updatedAt}`,
    })
    .where(eq(artistPage.workspaceId, workspaceId));

async function closeReports(
  tx: Transaction,
  workspaceId: string,
  decision: "taken_down" | "kept",
): Promise<number> {
  const closed = await tx
    .update(artistPageReport)
    .set({ decision, decidedAt: sql`now()` })
    .where(and(eq(artistPageReport.workspaceId, workspaceId), isNull(artistPageReport.decidedAt)))
    .returning({ id: artistPageReport.id });
  return closed.length;
}

/** Nobody sees the page from the next request on. False when there is nothing to take down any more. */
export async function takePageDown(input: {
  workspaceId: string;
  adminUserId: string;
  reason: string;
}): Promise<boolean> {
  const { workspaceId, adminUserId, reason } = input;
  return db().transaction(async (tx) => {
    const page = await lockPage(tx, workspaceId);
    if (!page || page.isDown) return false;
    await setTakenDown(tx, workspaceId, reason);
    const reports = await closeReports(tx, workspaceId, "taken_down");
    await recordAdminAudit(
      {
        actorUserId: adminUserId,
        action: "artist_page_taken_down",
        targetType: "artist_page",
        targetId: workspaceId,
        note: reason,
        details: { address: page.address, reports },
      },
      tx,
    );
    return true;
  });
}

/** Undoes that. The page is as the artist left it: on when it was on. */
export async function bringPageBack(input: {
  workspaceId: string;
  adminUserId: string;
}): Promise<void> {
  const { workspaceId, adminUserId } = input;
  await db().transaction(async (tx) => {
    const page = await lockPage(tx, workspaceId);
    if (!page?.isDown) return;
    await setTakenDown(tx, workspaceId, null);
    await recordAdminAudit(
      {
        actorUserId: adminUserId,
        action: "artist_page_brought_back",
        targetType: "artist_page",
        targetId: workspaceId,
        details: { address: page.address },
      },
      tx,
    );
  });
}

/** Nothing is wrong with the page: its reports are answered and it stays. */
export async function keepPage(input: { workspaceId: string; adminUserId: string }): Promise<void> {
  const { workspaceId, adminUserId } = input;
  await db().transaction(async (tx) => {
    const page = await lockPage(tx, workspaceId);
    // Another admin took it down in the meantime, which answered the reports.
    if (!page || page.isDown) return;
    const reports = await closeReports(tx, workspaceId, "kept");
    if (reports === 0) return;
    await recordAdminAudit(
      {
        actorUserId: adminUserId,
        action: "artist_page_reports_closed",
        targetType: "artist_page",
        targetId: workspaceId,
        details: { address: page.address, reports },
      },
      tx,
    );
  });
}
