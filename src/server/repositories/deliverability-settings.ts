import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { auditLog, channelAccount, workspace } from "@/server/db/schema";
import {
  optOutLineToStore,
  type DeliverabilitySettings,
} from "@/server/domain/deliverability-settings";
import { defaultOptOutLine, workspaceOptOutLine } from "@/server/services/opt-out-line";

/** The wording the workspace's emails carry; null only when the workspace is missing. */
export async function getWorkspaceOptOutLine(workspaceId: string): Promise<string | null> {
  const [row] = await db()
    .select({ optOutLine: workspace.optOutLine })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return row ? workspaceOptOutLine(row.optOutLine) : null;
}

/**
 * Saves the visible footer wording and header choice for this workspace's
 * current email account. Both updates and the audit record commit together.
 */
export async function saveDeliverabilitySettings(
  workspaceId: string,
  actorUserId: string,
  input: DeliverabilitySettings,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [account] = await tx
      .select({ id: channelAccount.id })
      .from(channelAccount)
      .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.type, "smtp_imap")))
      .orderBy(asc(channelAccount.createdAt), asc(channelAccount.id))
      .limit(1)
      .for("update");
    if (!account) return false;

    await tx
      .update(channelAccount)
      .set({ listUnsubscribeHeader: input.listUnsubscribeHeader })
      .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, account.id)));
    await tx
      .update(workspace)
      .set({ optOutLine: optOutLineToStore(input.optOutLine, defaultOptOutLine()) })
      .where(eq(workspace.id, workspaceId));
    await tx.insert(auditLog).values({
      workspaceId,
      actorKind: "user",
      actorUserId,
      action: "channel_account.deliverability_updated",
      entity: "channel_account",
      entityId: account.id,
    });
    return true;
  });
}
