import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createFullTree, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { message, user } from "@/server/db/schema";
import { systemHealth } from "@/server/services/system-health";
import { adminOverview } from "./admin-stats";

const DAY = 86_400_000;

describe("adminOverview", () => {
  it("counts recent sign-ups, sent email and bounces", async () => {
    const now = new Date();
    const before = await adminOverview(now);

    await db()
      .insert(user)
      .values([
        {
          name: "Old Artist",
          email: `old-${randomUUID()}@example.com`,
          createdAt: new Date(now.getTime() - 40 * DAY),
        },
        {
          name: "New Artist",
          email: `new-${randomUUID()}@example.com`,
          createdAt: new Date(now.getTime() - 10 * DAY),
        },
      ]);
    const workspaceId = await createWorkspace();
    const { messageId } = await createFullTree(workspaceId);
    await db()
      .update(message)
      .set({ state: "sent", sentAt: now, bouncedAt: now, bounceReason: "address_unknown" })
      .where(eq(message.id, messageId));

    const after = await adminOverview(now);
    // The fixture tree adds its owner account today; the new artist joined 10 days ago.
    expect(after.signUps7d - before.signUps7d).toBe(1);
    expect(after.signUps30d - before.signUps30d).toBe(2);
    expect(after.emailsSentToday - before.emailsSentToday).toBe(1);
    expect(after.emailsSent7d - before.emailsSent7d).toBe(1);
    expect(after.bounced7d - before.bounced7d).toBe(1);
    expect(after.activeWorkspaces30d - before.activeWorkspaces30d).toBe(1);
  });
});

describe("systemHealth", () => {
  it("reports every line, hiding the backup line without a backup folder", async () => {
    const lines = await systemHealth(new Date());
    expect(lines.map((line) => line.key)).toEqual([
      "database",
      "migrations",
      "worker",
      "jobs_failed",
      "disk",
      "audio_served",
      "mail_accounts",
      "backup",
      "version",
      "licence",
    ]);
    const byKey = Object.fromEntries(lines.map((line) => [line.key, line]));
    expect(byKey.database?.status).toBe("ok");
    expect(byKey.backup?.status).toBe("hidden");
    // Licensed with the test key (tests/integration/config.ts); never the token itself.
    expect(byKey.licence).toMatchObject({ status: "ok", value: { state: "licensed" } });
    expect(JSON.stringify(byKey.licence)).not.toContain(process.env.LINKTRACK_LICENCE ?? "-");
    expect(byKey.migrations?.value.applied).toBeGreaterThanOrEqual(23);
  });
});
