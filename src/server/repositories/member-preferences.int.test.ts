import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createFullTree, createWorkspace, expectPgError } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { PG_FOREIGN_KEY_VIOLATION } from "@/server/db/errors";
import { memberPreference, user, workspaceMember } from "@/server/db/schema";
import { DEFAULT_SENT_TILES } from "@/server/domain/sent-tiles";
import { getSentTilesChoice, saveSentTilesChoice } from "./member-preferences";

async function addMember(workspaceId: string): Promise<string> {
  const [row] = await db()
    .insert(user)
    .values({ name: "Sam Example", email: `member-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!row) throw new Error("user fixture insert failed");
  await db().insert(workspaceMember).values({ workspaceId, userId: row.id });
  return row.id;
}

async function storedTiles(workspaceId: string, userId: string) {
  const [row] = await db()
    .select({ sentTiles: memberPreference.sentTiles })
    .from(memberPreference)
    .where(and(eq(memberPreference.workspaceId, workspaceId), eq(memberPreference.userId, userId)));
  return row?.sentTiles;
}

describe("member preferences", () => {
  it("keeps each member's Sent squares to themselves, per workspace", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const memberId = await addMember(workspaceId);
    const colleagueId = await addMember(workspaceId);
    await db().insert(workspaceMember).values({ workspaceId: otherWorkspaceId, userId: memberId });

    expect(await getSentTilesChoice(workspaceId, memberId)).toEqual(DEFAULT_SENT_TILES);

    await saveSentTilesChoice(workspaceId, memberId, ["downloaded", "wentToSoundCloud"]);
    expect(await getSentTilesChoice(workspaceId, memberId)).toEqual([
      "downloaded",
      "wentToSoundCloud",
    ]);
    expect(await getSentTilesChoice(workspaceId, colleagueId)).toEqual(DEFAULT_SENT_TILES);
    expect(await getSentTilesChoice(otherWorkspaceId, memberId)).toEqual(DEFAULT_SENT_TILES);

    await saveSentTilesChoice(workspaceId, memberId, []);
    expect(await getSentTilesChoice(workspaceId, memberId)).toEqual([]);

    // Choosing the defaults again stores nothing, so later defaults still apply.
    await saveSentTilesChoice(workspaceId, memberId, DEFAULT_SENT_TILES);
    expect(await storedTiles(workspaceId, memberId)).toBeNull();
    await saveSentTilesChoice(workspaceId, memberId, ["replied"]);
    await saveSentTilesChoice(workspaceId, memberId, null);
    expect(await getSentTilesChoice(workspaceId, memberId)).toEqual(DEFAULT_SENT_TILES);
  });

  it("ignores squares a later version no longer has", async () => {
    const workspaceId = await createWorkspace();
    const memberId = await addMember(workspaceId);
    await db()
      .insert(memberPreference)
      .values({ workspaceId, userId: memberId, sentTiles: ["retired_square", "replied"] });
    expect(await getSentTilesChoice(workspaceId, memberId)).toEqual(["replied"]);
  });

  it("refuses a choice for someone who is not a member, and goes when they leave", async () => {
    const workspaceId = await createWorkspace();
    const { ownerId } = await createFullTree(await createWorkspace());
    await expectPgError(
      saveSentTilesChoice(workspaceId, ownerId, ["opened"]),
      PG_FOREIGN_KEY_VIOLATION,
    );

    const memberId = await addMember(workspaceId);
    await saveSentTilesChoice(workspaceId, memberId, ["opened"]);
    await db()
      .delete(workspaceMember)
      .where(
        and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, memberId)),
      );
    expect(await storedTiles(workspaceId, memberId)).toBeUndefined();
  });
});
