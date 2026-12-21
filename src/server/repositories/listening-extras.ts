import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { listeningExtras } from "@/server/db/schema";
import { EMPTY_EXTRAS, extrasSchema, type SavedExtras } from "@/server/domain/page-extras";
import type { Executor } from "./messages";

/**
 * The artist's own questions and "More from me" links, whether or not their
 * plan shows them now. They reach a recipient's page, so they are checked
 * once more on the way out; a row that no longer passes counts as empty.
 */
export async function getListeningExtras(workspaceId: string): Promise<SavedExtras> {
  const [row] = await db()
    .select({
      questions: listeningExtras.questions,
      pressKit: listeningExtras.pressKitUrl,
      released: listeningExtras.releasedLinks,
    })
    .from(listeningExtras)
    .where(eq(listeningExtras.workspaceId, workspaceId));
  if (!row) return EMPTY_EXTRAS;
  const parsed = extrasSchema.safeParse({
    questions: row.questions,
    moreFromMe: { pressKit: row.pressKit, released: row.released },
  });
  return parsed.success ? parsed.data : EMPTY_EXTRAS;
}

/** Saves both lists at once, in the caller's transaction. */
export async function storeListeningExtras(
  executor: Executor,
  workspaceId: string,
  { questions, moreFromMe }: SavedExtras,
): Promise<void> {
  const values = {
    questions,
    pressKitUrl: moreFromMe.pressKit,
    releasedLinks: moreFromMe.released,
  };
  await executor
    .insert(listeningExtras)
    .values({ workspaceId, ...values })
    .onConflictDoUpdate({
      target: listeningExtras.workspaceId,
      set: { ...values, updatedAt: new Date() },
    });
}
