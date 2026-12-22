import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Auth } from "@/server/auth/auth";
import { hashPassword } from "@/server/auth/password";
import { db } from "@/server/db/client";
import { account, trackAudio, user } from "@/server/db/schema";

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

describe("plans on a personal copy", () => {
  it("are off whatever PLANS_ENABLED says, and a stored Max grant gives nothing", async () => {
    const { plansEnabled, hasBenefit, effectivePlan } = await import("@/server/services/plans");
    const { grantPlan } = await import("@/server/repositories/billing");
    const { createOwnedWorkspace } = await import("@/server/services/workspaces");
    expect(plansEnabled()).toBe(false);
    const [owner] = await db().select({ id: user.id }).from(user).limit(1);
    if (!owner) throw new Error("no account");
    const { id: workspaceId } = await createOwnedWorkspace({ userId: owner.id, userName: "Nova" });
    await grantPlan({ workspaceId, plan: "max", endsAt: null, note: "", grantedBy: owner.id });
    expect(await effectivePlan(workspaceId)).toBe("personal");
    expect(await hasBenefit(workspaceId, "ownLook")).toBe(false);
  });

  it("count no workspace over a plan's storage limit, whatever plan is on record", async () => {
    const { workspacesOverLimit } = await import("@/server/services/plans");
    const { grantPlan } = await import("@/server/repositories/billing");
    const { DEFAULT_PLAN_CATALOG } = await import("@/server/domain/plan-settings");
    const { createTrack, createWorkspace } = await import("@tests/integration/fixtures");
    const workspaceId = await createWorkspace("Echo Harbour");
    await grantPlan({ workspaceId, plan: "pro", endsAt: null, note: "", grantedBy: null });
    const trackId = await createTrack(workspaceId, "Long Set");
    await db()
      .insert(trackAudio)
      .values({
        workspaceId,
        trackId,
        storageKey: `${workspaceId}/long-set.wav`,
        originalName: "long-set.wav",
        contentType: "audio/wav",
        sizeBytes: 1.5 * 1024 ** 3,
      });
    const smallPro = {
      ...DEFAULT_PLAN_CATALOG,
      plans: {
        ...DEFAULT_PLAN_CATALOG.plans,
        pro: { ...DEFAULT_PLAN_CATALOG.plans.pro, storageMb: 1024 },
      },
    };
    // Every workspace here has Basic as a personal copy, which no plan limit covers.
    expect(await workspacesOverLimit(smallPro)).toEqual({ basic: 0, pro: 0, max: 0 });
  });

  it("says so on the admin health screen, with the number of accounts", async () => {
    const { systemHealth } = await import("@/server/services/system-health");
    const line = (await systemHealth(new Date())).find((entry) => entry.key === "licence");
    expect(line).toMatchObject({ status: "warn", value: { state: "missing" } });
    expect(Number(line?.value.accounts)).toBeGreaterThan(1);
  });
});
