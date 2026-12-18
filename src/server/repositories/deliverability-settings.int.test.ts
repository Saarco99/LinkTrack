import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createChannelAccount, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { channelAccount, user, workspace } from "@/server/db/schema";
import { UNSUBSCRIBE_URL_PLACEHOLDER } from "@/server/domain/deliverability-settings";
import { defaultOptOutLine } from "@/server/services/opt-out-line";
import { getWorkspaceOptOut, saveDeliverabilitySettings } from "./deliverability-settings";

async function createActor(): Promise<string> {
  const [row] = await db()
    .insert(user)
    .values({ name: "Robin Example", email: `robin-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!row) throw new Error("no user");
  return row.id;
}

describe("deliverability settings repository", () => {
  it("scopes the opt-out wording and header toggle to the current workspace", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const actorUserId = await createActor();
    const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
    const otherAccountId = await createChannelAccount(otherWorkspaceId, "unused-in-these-tests");
    const optOutLine = `A different note:\n${UNSUBSCRIBE_URL_PLACEHOLDER}`;

    expect((await getWorkspaceOptOut(workspaceId))?.line).toBe(defaultOptOutLine());
    expect(
      await saveDeliverabilitySettings(workspaceId, actorUserId, {
        listUnsubscribeHeader: true,
        optOutLineEnabled: true,
        optOutLine,
      }),
    ).toBe(true);

    const [account] = await db()
      .select({ listUnsubscribeHeader: channelAccount.listUnsubscribeHeader })
      .from(channelAccount)
      .where(eq(channelAccount.id, accountId));
    const [otherAccount] = await db()
      .select({ listUnsubscribeHeader: channelAccount.listUnsubscribeHeader })
      .from(channelAccount)
      .where(eq(channelAccount.id, otherAccountId));
    const [workspaceRow] = await db()
      .select({ optOutLine: workspace.optOutLine })
      .from(workspace)
      .where(eq(workspace.id, workspaceId));
    const [otherWorkspace] = await db()
      .select({ optOutLine: workspace.optOutLine })
      .from(workspace)
      .where(eq(workspace.id, otherWorkspaceId));

    expect(account?.listUnsubscribeHeader).toBe(true);
    expect(otherAccount?.listUnsubscribeHeader).toBe(false);
    expect(workspaceRow?.optOutLine).toBe(optOutLine);
    expect(otherWorkspace?.optOutLine).toBeNull();
    expect((await getWorkspaceOptOut(otherWorkspaceId))?.line).toBe(defaultOptOutLine());
    expect(await getWorkspaceOptOut(randomUUID())).toBeNull();
  });

  it("stores the translated default as null and keeps it following the translation", async () => {
    const workspaceId = await createWorkspace();
    await createChannelAccount(workspaceId, "unused-in-these-tests");
    const actorUserId = await createActor();
    await db()
      .update(workspace)
      .set({ optOutLine: `Custom:\n${UNSUBSCRIBE_URL_PLACEHOLDER}` })
      .where(eq(workspace.id, workspaceId));

    expect(
      await saveDeliverabilitySettings(workspaceId, actorUserId, {
        listUnsubscribeHeader: false,
        optOutLineEnabled: true,
        optOutLine: defaultOptOutLine(),
      }),
    ).toBe(true);
    const [row] = await db()
      .select({ optOutLine: workspace.optOutLine })
      .from(workspace)
      .where(eq(workspace.id, workspaceId));
    expect(row?.optOutLine).toBeNull();
    expect((await getWorkspaceOptOut(workspaceId))?.line).toBe(defaultOptOutLine());
  });

  it("turns the opt-out line off and keeps its wording for turning it back on", async () => {
    const workspaceId = await createWorkspace();
    await createChannelAccount(workspaceId, "unused-in-these-tests");
    const actorUserId = await createActor();
    const optOutLine = `Rather not?\n${UNSUBSCRIBE_URL_PLACEHOLDER}`;
    expect((await getWorkspaceOptOut(workspaceId))?.enabled).toBe(true);

    await saveDeliverabilitySettings(workspaceId, actorUserId, {
      listUnsubscribeHeader: false,
      optOutLineEnabled: false,
      optOutLine,
    });
    expect(await getWorkspaceOptOut(workspaceId)).toEqual({
      wording: optOutLine,
      enabled: false,
      line: null,
    });

    await saveDeliverabilitySettings(workspaceId, actorUserId, {
      listUnsubscribeHeader: false,
      optOutLineEnabled: true,
      optOutLine,
    });
    expect((await getWorkspaceOptOut(workspaceId))?.line).toBe(optOutLine);
  });

  it("does not save settings when the workspace has no email account", async () => {
    expect(
      await saveDeliverabilitySettings(await createWorkspace(), await createActor(), {
        listUnsubscribeHeader: true,
        optOutLineEnabled: true,
        optOutLine: defaultOptOutLine(),
      }),
    ).toBe(false);
  });
});
