import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { getAuth } from "@/server/auth/auth";
import { SESSION_IDLE_SECONDS } from "@/server/auth/constants";
import { db } from "@/server/db/client";
import { session, user } from "@/server/db/schema";

vi.setConfig({ testTimeout: 30_000 });

describe("sign-in sessions", () => {
  it("end one day after the last use", async () => {
    expect(SESSION_IDLE_SECONDS).toBe(24 * 60 * 60);
    const email = `idle-${randomUUID()}@example.com`;
    const before = Date.now();
    await getAuth().api.signUpEmail({
      body: { name: "Nova Lights", email, password: "correct horse battery staple" },
    });
    const [owner] = await db().select().from(user).where(eq(user.email, email));
    const rows = await db().select().from(session).where(eq(session.userId, owner!.id));
    expect(rows).toHaveLength(1);
    const lifetime = rows[0]!.expiresAt.getTime() - before;
    expect(lifetime).toBeGreaterThan(SESSION_IDLE_SECONDS * 1000 - 60_000);
    expect(lifetime).toBeLessThan(SESSION_IDLE_SECONDS * 1000 + 60_000);
  });
});
