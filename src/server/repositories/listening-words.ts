import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { listeningWords } from "@/server/db/schema";
import { pageWordsSchema, type PageWords } from "@/server/domain/page-words";
import type { Executor } from "./messages";

/**
 * The artist's own words for their listening pages, whether or not their plan
 * shows them now. They reach a recipient's page, so they are checked once more
 * on the way out; a row that no longer passes counts as no words at all.
 */
export async function getListeningWords(workspaceId: string): Promise<PageWords> {
  const [row] = await db()
    .select({ words: listeningWords.words })
    .from(listeningWords)
    .where(eq(listeningWords.workspaceId, workspaceId));
  if (!row) return {};
  const parsed = pageWordsSchema.safeParse(row.words);
  return parsed.success ? parsed.data : {};
}

/** Replaces the saved words, in the caller's transaction. */
export async function storeListeningWords(
  executor: Executor,
  workspaceId: string,
  words: PageWords,
): Promise<void> {
  await executor
    .insert(listeningWords)
    .values({ workspaceId, words })
    .onConflictDoUpdate({
      target: listeningWords.workspaceId,
      set: { words, updatedAt: new Date() },
    });
}
