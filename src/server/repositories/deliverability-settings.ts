import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import { auditLog, channelAccount, workspace } from "@/server/db/schema";
import { EMAIL_ACCOUNT_TYPES } from "./channel-accounts";
import {
  optOutLineToStore,
  type DeliverabilitySettings,
} from "@/server/domain/deliverability-settings";
import { defaultOptOutLine, workspaceOptOutWording } from "@/server/services/opt-out-line";

export interface WorkspaceOptOut {
  /** The saved wording, or the translated default; kept while the line is off. */
  wording: string;
  enabled: boolean;
  /** What messages end with: the wording, or null when it is off. */
  line: string | null;
}

/** The workspace's opt-out line setting; null only when the workspace is missing. */
export async function getWorkspaceOptOut(workspaceId: string): Promise<WorkspaceOptOut | null> {
  const [row] = await db()
    .select({ optOutLine: workspace.optOutLine, enabled: workspace.optOutLineEnabled })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  if (!row) return null;
  const wording = workspaceOptOutWording(row.optOutLine);
  return { wording, enabled: row.enabled, line: row.enabled ? wording : null };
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
      .where(
        and(
          eq(channelAccount.workspaceId, workspaceId),
          inArray(channelAccount.type, EMAIL_ACCOUNT_TYPES),
        ),
      )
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
      .set({
        optOutLine: optOutLineToStore(input.optOutLine, defaultOptOutLine()),
        optOutLineEnabled: input.optOutLineEnabled,
      })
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
