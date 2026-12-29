import "server-only";
import { and, asc, eq, exists, isNotNull, isNull, max } from "drizzle-orm";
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
  type PageChoice,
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
      hides: pageVersion.hides,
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
    const { name, roles, words, asksWillPlay, questions, hides } = input;
    const values = { name, roles, words, asksWillPlay, questions, hides };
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

/** Whether there was such a version. People it was picked for follow their role again. */
export async function deletePageVersion(workspaceId: string, id: string): Promise<boolean> {
  return db().transaction(async (tx) => {
    // Locked first, so nobody can be given it between the two steps.
    const [found] = await tx
      .select({ id: pageVersion.id })
      .from(pageVersion)
      .where(and(eq(pageVersion.workspaceId, workspaceId), eq(pageVersion.id, id)))
      .for("update");
    if (!found) return false;
    await tx
      .update(campaignRecipient)
      .set({ pageVersionId: null })
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.pageVersionId, id),
        ),
      );
    await tx
      .delete(pageVersion)
      .where(and(eq(pageVersion.workspaceId, workspaceId), eq(pageVersion.id, id)));
    return true;
  });
}

/** What is stored for one person in one campaign, as the choice it stands for. */
export const pageChoiceOf = (row: {
  pageVersionId: string | null;
  normalPage: boolean;
}): PageChoice =>
  row.pageVersionId !== null
    ? { kind: "version", id: row.pageVersionId }
    : { kind: row.normalPage ? "normal" : "role" };

/**
 * The person a link to a single track is for: their role today, and the page
 * picked for them. Null for a link to a release, which has no versions, and
 * when the contact is deleted.
 */
export async function personOfTrackLink(
  workspaceId: string,
  listenLinkId: string,
): Promise<{ role: ContactRole; choice: PageChoice } | null> {
  const [row] = await db()
    .select({
      role: contact.role,
      pageVersionId: campaignRecipient.pageVersionId,
      normalPage: campaignRecipient.normalPage,
    })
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
  return row ? { role: row.role, choice: pageChoiceOf(row) } : null;
}

/**
 * Picks the page of one person in one campaign of a single track. False when
 * there is no such person or version, or the campaign is a release or a sample.
 */
export async function storePageChoice(
  workspaceId: string,
  recipientId: string,
  choice: PageChoice,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    if (choice.kind === "version") {
      // Waits for a delete of the version, which locks it too.
      const [version] = await tx
        .select({ id: pageVersion.id })
        .from(pageVersion)
        .where(and(eq(pageVersion.workspaceId, workspaceId), eq(pageVersion.id, choice.id)))
        .for("share");
      if (!version) return false;
    }
    const inSingleTrack = tx
      .select({ id: campaign.id })
      .from(campaign)
      .where(
        and(
          eq(campaign.workspaceId, workspaceId),
          eq(campaign.id, campaignRecipient.campaignId),
          isNull(campaign.releaseId),
          eq(campaign.isSample, false),
        ),
      );
    const updated = await tx
      .update(campaignRecipient)
      .set({
        pageVersionId: choice.kind === "version" ? choice.id : null,
        normalPage: choice.kind === "normal",
      })
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.id, recipientId),
          isNotNull(campaignRecipient.contactId),
          exists(inSingleTrack),
        ),
      )
      .returning({ id: campaignRecipient.id });
    return updated.length > 0;
  });
}
