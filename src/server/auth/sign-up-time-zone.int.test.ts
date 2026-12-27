import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { user, workspace, workspaceMember } from "@/server/db/schema";

// An open instance without a mailer, for this file only, as in
// idle-sign-out.int.test.ts.
Object.assign(process.env, { ALLOW_SIGNUP: "true" });
for (const name of Object.keys(process.env)) {
  if (name.startsWith("SYSTEM_SMTP_") || name === "SYSTEM_MAIL_FROM") delete process.env[name];
}
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;
const { getAuth } = await import("@/server/auth/auth");

vi.setConfig({ testTimeout: 30_000 });

async function zoneAfterSignUp(extra: Record<string, unknown>): Promise<string | undefined> {
  const email = `zone-${randomUUID()}@example.com`;
  const body = { name: "Nova Lights", email, password: "correct horse battery staple", ...extra };
  await getAuth().api.signUpEmail({ body });
  const [row] = await db()
    .select({ timeZone: workspace.timezone })
    .from(workspace)
    .innerJoin(workspaceMember, eq(workspaceMember.workspaceId, workspace.id))
    .innerJoin(user, eq(user.id, workspaceMember.userId))
    .where(eq(user.email, email));
  return row?.timeZone;
}

describe("a new account's time zone", () => {
  it("is the one the browser sent", async () => {
    expect(await zoneAfterSignUp({ timeZone: "America/New_York" })).toBe("America/New_York");
  });

  it("stays not chosen when none or a made-up one was sent", async () => {
    expect(await zoneAfterSignUp({})).toBe("UTC");
    expect(await zoneAfterSignUp({ timeZone: "Nowhere/City" })).toBe("UTC");
  });
});
