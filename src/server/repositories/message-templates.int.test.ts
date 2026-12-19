import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { messageTemplate } from "@/server/db/schema";
import { templateLimits } from "@/server/domain/message-templates";
import {
  createMessageTemplate,
  deleteMessageTemplate,
  listMessageTemplates,
  renameMessageTemplate,
} from "./message-templates";

const TEXT = {
  subject: "{{first_name}}, {{track}} before it's out",
  body: "Hi {{first_name}},\n\n{{listen_link}}\n\n{{artist}}",
};

describe("message templates", () => {
  it("saves, lists by name, renames and deletes, with merge fields as written", async () => {
    const workspaceId = await createWorkspace();
    const labels = await createMessageTemplate(workspaceId, { name: "labels", ...TEXT });
    const djs = await createMessageTemplate(workspaceId, { name: "DJs I know", ...TEXT });
    if (!labels.ok || !djs.ok) throw new Error("not saved");

    expect(await listMessageTemplates(workspaceId)).toEqual([
      { id: djs.id, name: "DJs I know", ...TEXT },
      { id: labels.id, name: "labels", ...TEXT },
    ]);

    expect(await renameMessageTemplate(workspaceId, labels.id, "Labels")).toBe(true);
    expect(await deleteMessageTemplate(workspaceId, djs.id)).toBe(true);
    expect(await listMessageTemplates(workspaceId)).toEqual([
      { id: labels.id, name: "Labels", ...TEXT },
    ]);
  });

  it("stays inside the workspace", async () => {
    const workspaceId = await createWorkspace();
    const other = await createWorkspace();
    const saved = await createMessageTemplate(workspaceId, { name: "Mine", ...TEXT });
    if (!saved.ok) throw new Error("not saved");

    expect(await listMessageTemplates(other)).toEqual([]);
    expect(await renameMessageTemplate(other, saved.id, "Taken")).toBe(false);
    expect(await deleteMessageTemplate(other, saved.id)).toBe(false);
    expect(await listMessageTemplates(workspaceId)).toEqual([
      { id: saved.id, name: "Mine", ...TEXT },
    ]);
  });

  it("keeps the list short", async () => {
    const workspaceId = await createWorkspace();
    await db()
      .insert(messageTemplate)
      .values(
        Array.from({ length: templateLimits.perWorkspace }, (_, index) => ({
          workspaceId,
          name: `Template ${index}`,
          ...TEXT,
        })),
      );
    expect(await createMessageTemplate(workspaceId, { name: "One more", ...TEXT })).toEqual({
      ok: false,
      error: "too_many",
    });
    // Another workspace has its own room.
    const other = await createWorkspace();
    expect((await createMessageTemplate(other, { name: "First", ...TEXT })).ok).toBe(true);
  });
});
