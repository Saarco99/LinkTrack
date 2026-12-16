import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createFullTree, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { listenLink } from "@/server/db/schema";
import { listDownloadEnabledMessages } from "./listen-links";

describe("listDownloadEnabledMessages", () => {
  it("returns only this workspace's messages whose link allows downloads", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const otherTree = await createFullTree(otherWorkspaceId);
    const ids = [tree.messageId, otherTree.messageId, randomUUID()];

    expect(await listDownloadEnabledMessages(workspaceId, ids)).toEqual(new Set());
    expect(await listDownloadEnabledMessages(workspaceId, [])).toEqual(new Set());

    for (const linkId of [tree.linkId, otherTree.linkId]) {
      await db().update(listenLink).set({ allowDownload: true }).where(eq(listenLink.id, linkId));
    }
    expect(await listDownloadEnabledMessages(workspaceId, ids)).toEqual(new Set([tree.messageId]));
  });
});
