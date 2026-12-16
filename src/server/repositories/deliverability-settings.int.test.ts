import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createChannelAccount, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { channelAccount, user, workspace } from "@/server/db/schema";
import { DEFAULT_OPT_OUT_LINE } from "@/server/domain/deliverability-settings";
import { getWorkspaceOptOutLine, saveDeliverabilitySettings } from "./deliverability-settings";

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
    const optOutLine = `A different note:\n${DEFAULT_OPT_OUT_LINE.split("\n")[1]}`;

    expect(await getWorkspaceOptOutLine(workspaceId)).toBe(DEFAULT_OPT_OUT_LINE);
    expect(
      await saveDeliverabilitySettings(workspaceId, actorUserId, {
        listUnsubscribeHeader: true,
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
    expect(otherWorkspace?.optOutLine).toBe(DEFAULT_OPT_OUT_LINE);
    expect(await getWorkspaceOptOutLine(otherWorkspaceId)).toBe(DEFAULT_OPT_OUT_LINE);
  });

  it("does not save settings when the workspace has no email account", async () => {
    expect(
      await saveDeliverabilitySettings(await createWorkspace(), await createActor(), {
        listUnsubscribeHeader: true,
        optOutLine: DEFAULT_OPT_OUT_LINE,
      }),
    ).toBe(false);
  });
});
