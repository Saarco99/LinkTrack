import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import {
  adminAuditEvent,
  planCatalog as planCatalogTable,
  planSetting,
  trackAudio,
  user,
} from "@/server/db/schema";
import { DEFAULT_PLAN_CATALOG, type PlanCatalog } from "@/server/domain/plan-settings";
import { grantPlan } from "@/server/repositories/billing";
import { loadPlanCatalog, savePlanCatalog } from "@/server/repositories/plan-settings";
import { listWorkspacePlans, planCatalog, workspacesOverLimit } from "@/server/services/plans";
import { uploadTrackAudio, workspaceStorageLimit } from "@/server/services/track-audio";

const GB = 1024 ** 3;

// Who is signed in; requireAdmin() and the database behind it are the real ones.
const { requireMember } = vi.hoisted(() => ({ requireMember: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/server/services/plan-names", () => ({
  ownPlanText: async () => ({
    basic: { name: "Basic", description: "One" },
    pro: { name: "Pro", description: "Two" },
    max: { name: "Max", description: "Three" },
  }),
}));
const { planSettingsAction } = await import("./actions");

async function signIn(access: { admin: boolean; twoFactor: boolean }): Promise<string> {
  const [row] = await db()
    .insert(user)
    .values({
      name: "Robin Example",
      email: `plans-${randomUUID()}@example.com`,
      platformRole: access.admin ? "admin" : null,
      twoFactorEnabled: access.twoFactor,
    })
    .returning({ id: user.id });
  if (!row) throw new Error("no user");
  requireMember.mockResolvedValue({ user: { id: row.id }, sessionId: randomUUID() });
  return row.id;
}

function submit(intent: string, changes: Record<string, string> = {}) {
  const formData = new FormData();
  const fields = {
    intent,
    version: "0",
    currency: "USD",
    "basic-name": "Basic",
    "basic-description": "One",
    "basic-storage": "1",
    "pro-name": "Pro",
    "pro-description": "Two",
    "pro-storage": "5",
    "pro-monthlyPrice": "7",
    "max-name": "Max",
    "max-description": "Three",
    "max-storage": "50",
    ...changes,
  };
  for (const [name, value] of Object.entries(fields)) formData.set(name, value);
  return planSettingsAction({ status: "idle" }, formData);
}

const withProStorage = (storageMb: number): PlanCatalog => ({
  ...DEFAULT_PLAN_CATALOG,
  plans: {
    ...DEFAULT_PLAN_CATALOG.plans,
    pro: { ...DEFAULT_PLAN_CATALOG.plans.pro, storageMb },
  },
});

const clear = () => db().delete(planCatalogTable);
beforeEach(clear);
// The settings are the whole site's, so none are left for other tests.
afterAll(clear);

describe("who may change the plans", () => {
  it("refuses everyone who is not an admin with two-step sign-in", async () => {
    for (const access of [
      { admin: false, twoFactor: true },
      { admin: true, twoFactor: false },
    ]) {
      await signIn(access);
      for (const intent of ["preview", "confirm"]) {
        await expect(submit(intent)).rejects.toThrow(/NEXT_(HTTP_ERROR_FALLBACK;404|REDIRECT)/);
      }
    }
    expect(await loadPlanCatalog()).toEqual({ catalog: DEFAULT_PLAN_CATALOG, version: 0 });
  });
});

describe("an admin's change", () => {
  it("is previewed, then saved with its old and new values in the log", async () => {
    const adminId = await signIn({ admin: true, twoFactor: true });
    expect(await submit("preview")).toMatchObject({ status: "preview", preview: { version: 0 } });
    expect((await loadPlanCatalog()).version).toBe(0);

    expect(await submit("confirm")).toEqual({ status: "saved" });
    const { catalog, version } = await loadPlanCatalog();
    expect(version).toBe(1);
    expect(catalog.plans.pro).toEqual({
      name: null,
      description: null,
      storageMb: 5120,
      monthlyPriceMinor: 700,
      yearlyPriceMinor: null,
    });

    const [event] = await db()
      .select()
      .from(adminAuditEvent)
      .where(eq(adminAuditEvent.action, "plan_settings_changed"))
      .orderBy(desc(adminAuditEvent.createdAt))
      .limit(1);
    expect(event).toMatchObject({
      actorUserId: adminId,
      targetType: "plan_catalog",
      details: {
        changes: [
          { field: "storageMb", plan: "pro", from: 10_240, to: 5120 },
          { field: "monthlyPriceMinor", plan: "pro", from: null, to: 700 },
        ],
      },
    });
  });

  it("never overwrites what another admin saved in the meantime", async () => {
    const adminId = await signIn({ admin: true, twoFactor: true });
    const save = (storageMb: number) =>
      savePlanCatalog({ catalog: withProStorage(storageMb), version: 0, actorUserId: adminId });
    const results = await Promise.all([save(5120), save(6144)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results).toContainEqual({ ok: false, code: "changed_meanwhile" });
    expect((await loadPlanCatalog()).version).toBe(1);
    expect(await db().select().from(planSetting)).toHaveLength(3);
  });

  it("counts at once with plans on, and changes nothing with plans off", async () => {
    const adminId = await signIn({ admin: true, twoFactor: true });
    const workspaceId = await createWorkspace();
    await grantPlan({ workspaceId, plan: "pro", endsAt: null, note: "Beta", grantedBy: null });
    const limit = (on: boolean) => workspaceStorageLimit(workspaceId, undefined, on);
    expect(await limit(true)).toBe(10 * GB);

    await savePlanCatalog({ catalog: withProStorage(5120), version: 0, actorUserId: adminId });
    expect(await limit(true)).toBe(5 * GB);
    const listed = await listWorkspacePlans([workspaceId], undefined, true);
    expect(listed.get(workspaceId)?.storageLimitBytes).toBe(5 * GB);
    // STORAGE_LIMIT_MB's default, and the standard plans.
    expect(await limit(false)).toBe(GB);
    expect(await planCatalog(false)).toEqual(DEFAULT_PLAN_CATALOG);
  });
});

describe("a lower limit", () => {
  it("counts the accounts above it, keeps their files and refuses new uploads", async () => {
    const adminId = await signIn({ admin: true, twoFactor: true });
    const workspaceId = await createWorkspace();
    await grantPlan({ workspaceId, plan: "pro", endsAt: null, note: "Beta", grantedBy: null });
    const trackId = await createTrack(workspaceId, "Long Set");
    // Other test files leave large workspaces behind, so the count is compared
    // with the same limit before and after this one's upload.
    const before = await workspacesOverLimit(withProStorage(1024));
    await db()
      .insert(trackAudio)
      .values({
        workspaceId,
        trackId,
        storageKey: `${workspaceId}/long-set.wav`,
        originalName: "long-set.wav",
        contentType: "audio/wav",
        sizeBytes: 1.5 * GB,
      });
    const after = await workspacesOverLimit(withProStorage(1024));
    expect(after).toEqual({ ...before, pro: before.pro + 1 });

    await savePlanCatalog({ catalog: withProStorage(1024), version: 0, actorUserId: adminId });
    const limit = await workspaceStorageLimit(workspaceId, undefined, true);
    const nextTrack = await createTrack(workspaceId, "Next One");
    const body = new Blob(["RIFF....WAVE"]).stream();
    expect(
      await uploadTrackAudio(workspaceId, nextTrack, { fileName: "a.wav", body }, limit),
    ).toEqual({ ok: false, error: "storage_full" });
    const kept = await db().select().from(trackAudio).where(eq(trackAudio.trackId, trackId));
    expect(kept).toHaveLength(1);
  });
});
