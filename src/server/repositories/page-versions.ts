import "server-only";
import { and, asc, eq, isNull, max } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  pageVersion,
  workspace,
} from "@/server/db/schema";
import type { ContactRole } from "@/server/domain/contacts/contact-options";
import {
  versionProblem,
  versionWordsSchema,
  type PageVersion,
  type PageVersionInput,
  type PageVersionProblem,
} from "@/server/domain/page-versions";
import type { Executor } from "./messages";

/**
 * The artist's page versions in their order, whether or not the plan shows
 * them now. Like the words of the normal page they are checked once more on
 * the way out; words that no longer pass count as none.
 */
export async function listPageVersions(
  workspaceId: string,
  executor: Executor = db(),
): Promise<PageVersion[]> {
  const rows = await executor
    .select({
      id: pageVersion.id,
      name: pageVersion.name,
      roles: pageVersion.roles,
      words: pageVersion.words,
    })
    .from(pageVersion)
    .where(eq(pageVersion.workspaceId, workspaceId))
    .orderBy(asc(pageVersion.position), asc(pageVersion.id));
  return rows.map((row) => {
    const words = versionWordsSchema.safeParse(row.words);
    return { ...row, words: words.success ? words.data : {} };
  });
}

export type StorePageVersionResult =
  { ok: true; id: string } | { ok: false; error: PageVersionProblem | "not_found" };

/** Adds a version (`id` null) or replaces one. */
export async function storePageVersion(
  workspaceId: string,
  id: string | null,
  { name, roles, words }: PageVersionInput,
): Promise<StorePageVersionResult> {
  return db().transaction(async (tx) => {
    // Locking the workspace makes two saves at once take turns, so a role
    // never ends up on two versions and the limit holds.
    const [owner] = await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    if (!owner) return { ok: false, error: "not_found" };
    const versions = await listPageVersions(workspaceId, tx);
    const problem = versionProblem(versions, id, roles);
    if (problem) return { ok: false, error: problem };
    if (id !== null) {
      const [updated] = await tx
        .update(pageVersion)
        .set({ name, roles, words })
        .where(and(eq(pageVersion.workspaceId, workspaceId), eq(pageVersion.id, id)))
        .returning({ id: pageVersion.id });
      return updated ? { ok: true, id: updated.id } : { ok: false, error: "not_found" };
    }
    const [last] = await tx
      .select({ position: max(pageVersion.position) })
      .from(pageVersion)
      .where(eq(pageVersion.workspaceId, workspaceId));
    const [added] = await tx
      .insert(pageVersion)
      .values({ workspaceId, name, roles, words, position: (last?.position ?? 0) + 1 })
      .returning({ id: pageVersion.id });
    if (!added) throw new Error("insert returned no row");
    return { ok: true, id: added.id };
  });
}

/** Whether there was such a version. */
export async function deletePageVersion(workspaceId: string, id: string): Promise<boolean> {
  const deleted = await db()
    .delete(pageVersion)
    .where(and(eq(pageVersion.workspaceId, workspaceId), eq(pageVersion.id, id)))
    .returning({ id: pageVersion.id });
  return deleted.length > 0;
}

/**
 * The role, today, of the person a link to a single track is for. Null for a
 * link to a release, which has no versions, and when the contact is deleted.
 */
export async function roleOfTrackLink(
  workspaceId: string,
  listenLinkId: string,
): Promise<ContactRole | null> {
  const [row] = await db()
    .select({ role: contact.role })
    .from(listenLink)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .innerJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .where(
      and(
        eq(listenLink.workspaceId, workspaceId),
        eq(listenLink.id, listenLinkId),
        isNull(campaign.releaseId),
      ),
    );
  return row?.role ?? null;
}
