import "server-only";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { messageTemplate, workspace } from "@/server/db/schema";
import { templateLimits, type MessageTemplateInput } from "@/server/domain/message-templates";

export interface MessageTemplateRow {
  id: string;
  name: string;
  subject: string;
  body: string;
  /** A new campaign's message opens with this template. */
  isDefault: boolean;
}

const columns = {
  id: messageTemplate.id,
  name: messageTemplate.name,
  subject: messageTemplate.subject,
  body: messageTemplate.body,
  isDefault: messageTemplate.isDefault,
};

export async function listMessageTemplates(workspaceId: string): Promise<MessageTemplateRow[]> {
  return db()
    .select(columns)
    .from(messageTemplate)
    .where(eq(messageTemplate.workspaceId, workspaceId))
    .orderBy(asc(sql`lower(${messageTemplate.name})`), asc(messageTemplate.createdAt));
}

export type CreateMessageTemplateResult =
  { ok: true; id: string } | { ok: false; error: "too_many" };

/** Saves a new template, unless the workspace already has the most it may keep. */
export async function createMessageTemplate(
  workspaceId: string,
  input: MessageTemplateInput,
): Promise<CreateMessageTemplateResult> {
  return db().transaction(async (tx) => {
    // Two saves at once must not both pass the count below.
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    const [existing] = await tx
      .select({ total: count() })
      .from(messageTemplate)
      .where(eq(messageTemplate.workspaceId, workspaceId));
    if ((existing?.total ?? 0) >= templateLimits.perWorkspace) {
      return { ok: false, error: "too_many" };
    }
    const [created] = await tx
      .insert(messageTemplate)
      .values({ workspaceId, ...input })
      .returning({ id: messageTemplate.id });
    if (!created) throw new Error("template insert returned no row");
    return { ok: true, id: created.id };
  });
}

export async function renameMessageTemplate(
  workspaceId: string,
  templateId: string,
  name: string,
): Promise<boolean> {
  const updated = await db()
    .update(messageTemplate)
    .set({ name, updatedAt: new Date() })
    .where(and(eq(messageTemplate.workspaceId, workspaceId), eq(messageTemplate.id, templateId)))
    .returning({ id: messageTemplate.id });
  return updated.length > 0;
}

export async function deleteMessageTemplate(
  workspaceId: string,
  templateId: string,
): Promise<boolean> {
  const deleted = await db()
    .delete(messageTemplate)
    .where(and(eq(messageTemplate.workspaceId, workspaceId), eq(messageTemplate.id, templateId)))
    .returning({ id: messageTemplate.id });
  return deleted.length > 0;
}

/**
 * Makes one template the workspace's default, or clears it with null. False
 * when the template is not this workspace's; the current default then stays.
 */
export async function setDefaultMessageTemplate(
  workspaceId: string,
  templateId: string | null,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    // Two choices at once would both clear, then both set, and collide.
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    if (templateId !== null) {
      const [found] = await tx
        .select({ id: messageTemplate.id })
        .from(messageTemplate)
        .where(
          and(eq(messageTemplate.workspaceId, workspaceId), eq(messageTemplate.id, templateId)),
        );
      if (!found) return false;
    }
    // The old default is cleared first: the database allows only one.
    await tx
      .update(messageTemplate)
      .set({ isDefault: false, updatedAt: new Date() })
      .where(
        and(eq(messageTemplate.workspaceId, workspaceId), eq(messageTemplate.isDefault, true)),
      );
    if (templateId !== null) {
      await tx
        .update(messageTemplate)
        .set({ isDefault: true, updatedAt: new Date() })
        .where(
          and(eq(messageTemplate.workspaceId, workspaceId), eq(messageTemplate.id, templateId)),
        );
    }
    return true;
  });
}
