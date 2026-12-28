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
  samePageVersion,
  VERSION_WORD_KEYS,
  versionProblem,
  versionWordsSchema,
  type PageVersion,
  type PageVersionInput,
  type PageVersionProblem,
} from "@/server/domain/page-versions";
import { passingQuestions } from "@/server/domain/page-questions";
import { passingWords } from "@/server/domain/page-words";
import type { Executor } from "./messages";

/**
 * The artist's page versions in their order, whether or not the plan shows
 * them now. Like the words of the normal page they are checked once more on
 * the way out; a word or question that no longer passes counts as not written.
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
      asksWillPlay: pageVersion.asksWillPlay,
      questions: pageVersion.questions,
    })
    .from(pageVersion)
    .where(eq(pageVersion.workspaceId, workspaceId))
    .orderBy(asc(pageVersion.position), asc(pageVersion.id));
  return rows.map((row) => ({
    ...row,
    words: passingWords(versionWordsSchema, VERSION_WORD_KEYS, row.words),
    questions: passingQuestions(row.questions),
  }));
}

export type StorePageVersionResult =
  | { ok: true; id: string }
  | { ok: false; error: PageVersionProblem | "not_found" }
  /** Somebody saved it since the editor loaded it; `saved` is what it says now. */
  | { ok: false; error: "changed_elsewhere"; saved: PageVersion };

/** Which version a save replaces, and what the editor knew it to say. */
export interface KnownPageVersion {
  id: string;
  known: PageVersionInput;
}

/** Adds a version (`replaces` null) or replaces one the editor has seen as it is now. */
export async function storePageVersion(
  workspaceId: string,
  replaces: KnownPageVersion | null,
  input: PageVersionInput,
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
    const { name, roles, words, asksWillPlay, questions } = input;
    const values = { name, roles, words, asksWillPlay, questions };
    const id = replaces?.id ?? null;
    const versions = await listPageVersions(workspaceId, tx);
    if (replaces) {
      const saved = versions.find((version) => version.id === replaces.id);
      if (!saved) return { ok: false, error: "not_found" };
      // Already what is being saved: a second press after a lost answer.
      if (samePageVersion(saved, input)) return { ok: true, id: saved.id };
      if (!samePageVersion(saved, replaces.known)) {
        return { ok: false, error: "changed_elsewhere", saved };
      }
    }
    const problem = versionProblem(versions, id, roles);
    if (problem) return { ok: false, error: problem };
    if (id !== null) {
      const [updated] = await tx
        .update(pageVersion)
        .set(values)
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
      .values({ workspaceId, ...values, position: (last?.position ?? 0) + 1 })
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
