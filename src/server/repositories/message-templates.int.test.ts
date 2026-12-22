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
  setDefaultMessageTemplate,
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
      { id: djs.id, name: "DJs I know", ...TEXT, isDefault: false },
      { id: labels.id, name: "labels", ...TEXT, isDefault: false },
    ]);

    expect(await renameMessageTemplate(workspaceId, labels.id, "Labels")).toBe(true);
    expect(await deleteMessageTemplate(workspaceId, djs.id)).toBe(true);
    expect(await listMessageTemplates(workspaceId)).toEqual([
      { id: labels.id, name: "Labels", ...TEXT, isDefault: false },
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
      { id: saved.id, name: "Mine", ...TEXT, isDefault: false },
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

  it("keeps one default per workspace, which clearing or deleting takes away", async () => {
    const workspaceId = await createWorkspace();
    const a = await createMessageTemplate(workspaceId, { name: "A", ...TEXT });
    const b = await createMessageTemplate(workspaceId, { name: "B", ...TEXT });
    if (!a.ok || !b.ok) throw new Error("not saved");
    const defaults = async () =>
      (await listMessageTemplates(workspaceId)).filter((row) => row.isDefault).map((row) => row.id);

    expect(await setDefaultMessageTemplate(workspaceId, a.id)).toBe(true);
    expect(await defaults()).toEqual([a.id]);
    // Choosing another moves the default; it is never on two.
    expect(await setDefaultMessageTemplate(workspaceId, b.id)).toBe(true);
    expect(await defaults()).toEqual([b.id]);

    expect(await setDefaultMessageTemplate(workspaceId, null)).toBe(true);
    expect(await defaults()).toEqual([]);

    await setDefaultMessageTemplate(workspaceId, a.id);
    await deleteMessageTemplate(workspaceId, a.id);
    expect(await defaults()).toEqual([]);
  });

  it("never sets a default from another workspace", async () => {
    const workspaceId = await createWorkspace();
    const other = await createWorkspace();
    const mine = await createMessageTemplate(workspaceId, { name: "Mine", ...TEXT });
    const theirs = await createMessageTemplate(other, { name: "Theirs", ...TEXT });
    if (!mine.ok || !theirs.ok) throw new Error("not saved");
    await setDefaultMessageTemplate(workspaceId, mine.id);

    // Unknown here: nothing changes, and the current default stays.
    expect(await setDefaultMessageTemplate(workspaceId, theirs.id)).toBe(false);
    expect(await setDefaultMessageTemplate(other, mine.id)).toBe(false);
    expect((await listMessageTemplates(workspaceId))[0]?.isDefault).toBe(true);
    expect((await listMessageTemplates(other))[0]?.isDefault).toBe(false);
    await setDefaultMessageTemplate(other, null);
    expect((await listMessageTemplates(workspaceId))[0]?.isDefault).toBe(true);
  });

  it("refuses a second default at the database", async () => {
    const workspaceId = await createWorkspace();
    await expect(
      db()
        .insert(messageTemplate)
        .values([
          { workspaceId, name: "One", ...TEXT, isDefault: true },
          { workspaceId, name: "Two", ...TEXT, isDefault: true },
        ]),
    ).rejects.toThrow();
  });
});
