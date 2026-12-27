import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import { auditLog } from "@/server/db/schema";
import { getWorkspaceTimeZone, saveWorkspaceTimeZone } from "./workspace-time-zone";

describe("the artist's time zone", () => {
  it("starts as UTC and changes only for the workspace that saved it", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const userId = await createUser();
    expect(await getWorkspaceTimeZone(workspaceId)).toBe("UTC");

    expect(await saveWorkspaceTimeZone(workspaceId, userId, "America/New_York")).toBe(true);

    expect(await getWorkspaceTimeZone(workspaceId)).toBe("America/New_York");
    expect(await getWorkspaceTimeZone(otherWorkspaceId)).toBe("UTC");
    const logged = await db()
      .select({ actorUserId: auditLog.actorUserId })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.workspaceId, workspaceId),
          eq(auditLog.action, "workspace.time_zone_updated"),
        ),
      );
    expect(logged).toEqual([{ actorUserId: userId }]);
  });
});
