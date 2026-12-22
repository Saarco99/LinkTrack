import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Auth } from "@/server/auth/auth";
import { hashPassword } from "@/server/auth/password";
import { db } from "@/server/db/client";
import { account, user } from "@/server/db/schema";

// A copy without a licence, for this file only: set before the first env()
// read, and the cached auth instance is dropped. Sign-up is open and plans are
// on, to show that neither counts on a personal copy.
delete process.env.LINKTRACK_LICENCE;
Object.assign(process.env, { ALLOW_SIGNUP: "true", PLANS_ENABLED: "true" });
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;

const { getAuth } = await import("@/server/auth/auth");
const { currentSignUpDecision } = await import("@/server/services/workspaces");

vi.setConfig({ testTimeout: 30_000 });

const PASSWORD = "correct horse battery staple";

/** An account made before the copy lost its licence (fictional people). */
async function existingAccount(name: string): Promise<string> {
  const email = `${name.toLowerCase().replace(/\W+/g, "-")}-${randomUUID()}@example.com`;
  const [created] = await db()
    .insert(user)
    .values({ name, email, emailVerified: true })
    .returning({ id: user.id });
  if (!created) throw new Error("user insert returned no row");
  await db()
    .insert(account)
    .values({
      userId: created.id,
      accountId: created.id,
      providerId: "credential",
      password: await hashPassword(PASSWORD),
    });
  return email;
}

describe("a personal copy that already has several accounts", () => {
  const emails: string[] = [];

  beforeAll(async () => {
    emails.push(await existingAccount("Nova Lights"), await existingAccount("Echo Harbour"));
  });

  it("says it has room for one account, even with ALLOW_SIGNUP on", async () => {
    expect(await currentSignUpDecision()).toEqual({ allowed: false, reason: "personal_copy" });
  });

  it("creates no new account", async () => {
    const email = `stranger-${randomUUID()}@example.com`;
    await expect(
      getAuth().api.signUpEmail({ body: { name: "Someone Else", email, password: PASSWORD } }),
    ).rejects.toMatchObject({ body: { code: "PERSONAL_COPY" } });
    expect(await db().select().from(user).where(eq(user.email, email))).toEqual([]);
  });

  it("keeps every existing account signing in", async () => {
    for (const email of emails) {
      const signedIn = await getAuth().api.signInEmail({ body: { email, password: PASSWORD } });
      expect(signedIn.token).toEqual(expect.any(String));
    }
  });
});
