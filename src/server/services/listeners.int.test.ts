import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createArtist } from "@tests/integration/pool";
import { env } from "@/lib/env";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import {
  adminAuditEvent,
  listenerProfile,
  poolBlock,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import { SITE_THEME_COOKIE } from "@/server/domain/site-theme";
import { getAppearance } from "@/server/repositories/appearance";
import { listMessageTemplates } from "@/server/repositories/message-templates";
import {
  addTester,
  listTesters,
  removeTester,
  setTesterFeature,
} from "@/server/repositories/testers";
import {
  getListenerProfile,
  leavePool,
  listenerData,
  poolIsThereFor,
  saveListenerProfile,
} from "@/server/services/listeners";
import { getActiveMembership, startArtistSide } from "@/server/services/workspaces";

// An open instance with the pool open to one tester, for this file only, as in
// sign-up-time-zone.int.test.ts. Nothing listens on the mailer's port.
const TESTER = `tester-${randomUUID()}@example.com`;
const LIGHT_TESTER = `light-${randomUUID()}@example.com`;
const THROWAWAY = `tester-${randomUUID()}@mailinator.com`;
Object.assign(process.env, {
  SUPPORT_EMAIL: "support@example.com",
  ALLOW_SIGNUP: "true",
  POOL_MODE: "testers",
  POOL_TESTERS: `${TESTER},${LIGHT_TESTER},${THROWAWAY}`,
  PRIVATE_POOLS: "testers",
  SYSTEM_SMTP_HOST: "127.0.0.1",
  SYSTEM_SMTP_PORT: "9",
  SYSTEM_SMTP_SECURITY: "none",
  SYSTEM_MAIL_FROM: "accounts@example.com",
});
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;
const { getAuth } = await import("@/server/auth/auth");

vi.setConfig({ testTimeout: 30_000 });

// The first account of an instance cannot be a listener's.
beforeAll(async () => {
  await createArtist();
});

async function signUp(email: string, extra: Record<string, unknown> = {}): Promise<string> {
  const body = { name: "Mara Voss", email, password: "correct horse battery staple", ...extra };
  await getAuth().api.signUpEmail({ body });
  const [row] = await db().select({ id: user.id }).from(user).where(eq(user.email, email));
  if (!row) throw new Error("no account");
  return row.id;
}

/** An account that only listens, made past the sign-up. */
async function listenerOnly(): Promise<{ userId: string; userName: string }> {
  const userId = randomUUID();
  const userName = "Mara Voss";
  await db()
    .insert(user)
    .values({ id: userId, name: userName, email: `${userId}@example.com`, emailVerified: true });
  await saveListenerProfile(userId, input);
  return { userId, userName };
}

const workspacesOf = (userId: string) =>
  db()
    .select({ id: workspaceMember.workspaceId })
    .from(workspaceMember)
    .where(eq(workspaceMember.userId, userId));

const profile = { publicName: "Mara", role: "dj", genres: ["house"] } as const;
const input = { ...profile, genres: [...profile.genres] };

describe("listener accounts", () => {
  it("have no workspace, a profile that can change, and go at once with everything", async () => {
    const userId = await signUp(TESTER, { side: "listener" });
    expect(await workspacesOf(userId)).toEqual([]);
    expect(await getListenerProfile(userId)).toBeNull();

    await saveListenerProfile(userId, input);
    await saveListenerProfile(userId, { ...input, role: "label", genres: ["house", "techno"] });
    expect(await getListenerProfile(userId)).toEqual({
      publicName: "Mara",
      role: "label",
      genres: ["house", "techno"],
      feedLearns: true,
    });
    expect(await listenerData(userId)).toMatchObject({
      account: { name: "Mara Voss", email: TESTER },
      listener: { publicName: "Mara", role: "label" },
    });

    const signedInAt = new Date();
    const nextWeek = new Date(signedInAt.getTime() + 7 * 24 * 60 * 60 * 1000);
    expect(await leavePool({ userId, signedInAt, now: nextWeek })).toEqual({
      ok: false,
      code: "sign_in_again",
    });
    expect(await getListenerProfile(userId)).not.toBeNull();

    expect(await leavePool({ userId, signedInAt })).toEqual({ ok: true, accountDeleted: true });
    expect(await db().select().from(user).where(eq(user.id, userId))).toEqual([]);
    expect(
      await db().select().from(listenerProfile).where(eq(listenerProfile.userId, userId)),
    ).toEqual([]);
  });

  it("start light when they sign up on the light page", async () => {
    const response = await getAuth().handler(
      new Request(`${env().APP_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: env().APP_URL,
          cookie: `${SITE_THEME_COOKIE}=light`,
        },
        body: JSON.stringify({
          name: "Mara Voss",
          email: LIGHT_TESTER,
          password: "correct horse battery staple",
          side: "listener",
        }),
      }),
    );
    expect(response.status).toBe(200);
    const [row] = await db().select().from(user).where(eq(user.email, LIGHT_TESTER));
    expect(await workspacesOf(row!.id)).toEqual([]);
    expect((await getAppearance(row!.id)).theme).toBe("daylight");
  });

  it("are refused for an address the pool is not open to, and for a throwaway one", async () => {
    for (const email of [`stranger-${randomUUID()}@example.com`, THROWAWAY]) {
      await expect(signUp(email, { side: "listener" })).rejects.toThrow();
      expect(await db().select().from(user).where(eq(user.email, email))).toEqual([]);
    }
  });

  it("are there for somebody who tries private pools alone, and the pool stays closed to them", async () => {
    const { userId: adminUserId } = await listenerOnly();
    const email = `invited-${randomUUID()}@example.com`;
    await addTester({ email, features: ["privatePools"], adminUserId });
    const userId = await signUp(email, { side: "listener" });
    expect(await workspacesOf(userId)).toEqual([]);
    expect(await poolIsThereFor({ email, emailVerified: true })).toBe(false);
  });

  it("an artist gets a workspace as before, and keeps it after leaving the pool", async () => {
    for (const extra of [{}, { side: "artist" }]) {
      const userId = await signUp(`artist-${randomUUID()}@example.com`, extra);
      const [own] = await workspacesOf(userId);
      expect(own).toBeDefined();
      await saveListenerProfile(userId, input);
      expect(await leavePool({ userId, signedInAt: new Date() })).toEqual({
        ok: true,
        accountDeleted: false,
      });
      expect(await getListenerProfile(userId)).toBeNull();
      expect(await workspacesOf(userId)).toEqual([own]);
      expect(
        await db()
          .select({ id: workspace.id })
          .from(workspace)
          .where(eq(workspace.id, own?.id ?? "")),
      ).toHaveLength(1);
    }
  });
});

describe("testers that an admin added", () => {
  const added = async (email: string) =>
    (await listTesters()).find((tester) => tester.email === email);
  const features = ["pool"] as const;

  it("can sign up and use the pool until they are taken off, without a restart", async () => {
    const { userId: adminUserId } = await listenerOnly();
    const email = `added-${randomUUID()}@example.com`;
    await expect(signUp(email, { side: "listener" })).rejects.toThrow();

    expect(await addTester({ email: email.toUpperCase(), features, adminUserId })).toBe(true);
    expect(await addTester({ email, features, adminUserId })).toBe(false);
    expect(await added(email)).toMatchObject({ userId: null, state: "none" });

    const userId = await signUp(email, { side: "listener" });
    const account = (emailVerified: boolean) => ({ email, emailVerified });
    expect(await added(email)).toMatchObject({ userId, state: "unconfirmed" });
    expect(await poolIsThereFor(account(false))).toBe(false);
    expect(await poolIsThereFor(account(true))).toBe(true);
    await db().update(user).set({ emailVerified: true }).where(eq(user.id, userId));
    expect(await added(email)).toMatchObject({ state: "ready" });
    await db().insert(poolBlock).values({ userId, reason: "Again and again." });
    expect(await added(email)).toMatchObject({ state: "blocked" });
    await db().update(user).set({ suspendedAt: new Date() }).where(eq(user.id, userId));
    expect(await added(email)).toMatchObject({ state: "suspended", onServer: false });

    const { id } = (await added(email))!;
    await removeTester({ id: id!, adminUserId });
    await removeTester({ id: id!, adminUserId });
    expect(await added(email)).toBeUndefined();
    expect(await poolIsThereFor(account(true))).toBe(false);

    // The log cannot be changed later, so it must not hold the address.
    const log = await db().select().from(adminAuditEvent).where(eq(adminAuditEvent.targetId, id!));
    expect(log.map(({ action }) => action).sort()).toEqual([
      "pool_tester_added",
      "pool_tester_removed",
    ]);
    expect(JSON.stringify(log).toLowerCase()).not.toContain(email);
  });

  it("are listed with those from the settings, who cannot be added again", async () => {
    const { userId: adminUserId } = await listenerOnly();
    expect(await added(THROWAWAY)).toMatchObject({ id: null, onServer: true, state: "none" });
    expect(await addTester({ email: THROWAWAY, features, adminUserId })).toBe(false);
  });

  it("try one feature or more, and only a change is logged", async () => {
    const { userId: adminUserId } = await listenerOnly();
    const email = `features-${randomUUID()}@example.com`;
    const person = { email, adminUserId };
    const turn = (feature: "pool" | "artistPages", isOn: boolean) =>
      setTesterFeature({ ...person, feature, isOn });
    // Nobody is put on the list by turning something off.
    await turn("pool", false);
    expect(await added(email)).toBeUndefined();

    expect(await addTester({ ...person, features: ["artistPages"] })).toBe(true);
    expect(await poolIsThereFor({ email, emailVerified: true })).toBe(false);
    expect(await addTester({ ...person, features: ["artistPages", "pool"] })).toBe(true);
    expect(await addTester({ ...person, features: ["pool"] })).toBe(false);
    const { id, features: all } = (await added(email))!;
    expect(all).toEqual(["pool", "artistPages"]);
    expect(await poolIsThereFor({ email, emailVerified: true })).toBe(true);

    await turn("pool", false);
    await turn("pool", false);
    await turn("artistPages", false);
    // Still on the list, so that a wrong press is easy to take back.
    expect(await added(email)).toMatchObject({ id, features: [] });
    expect(await poolIsThereFor({ email, emailVerified: true })).toBe(false);

    const log = await db().select().from(adminAuditEvent).where(eq(adminAuditEvent.targetId, id!));
    expect(log.map(({ details }) => details.features).sort()).toEqual([
      "",
      "artistPages",
      "artistPages",
      "pool, artistPages",
    ]);
    expect(JSON.stringify(log)).not.toContain(email);
  });

  it("from the settings keep the pool, and can try something else", async () => {
    const { userId: adminUserId } = await listenerOnly();
    const person = { email: THROWAWAY, adminUserId };
    await setTesterFeature({ ...person, feature: "artistPages", isOn: true });
    expect(await added(THROWAWAY)).toMatchObject({
      onServer: true,
      features: ["pool", "artistPages"],
    });
    const { id } = (await added(THROWAWAY))!;
    await removeTester({ id: id!, adminUserId });
    expect(await added(THROWAWAY)).toMatchObject({ id: null, features: ["pool"] });
  });

  it("leave the list with their account", async () => {
    const { userId } = await listenerOnly();
    const email = `${userId}@example.com`;
    await addTester({ email, features, adminUserId: userId });
    await leavePool({ userId, signedInAt: new Date() });
    expect(await added(email)).toBeUndefined();
  });
});

describe("a listener who starts sending music", () => {
  it("gets one workspace, also after two presses at the same moment, and stays a listener", async () => {
    const owner = await listenerOnly();
    expect(await Promise.all([startArtistSide(owner), startArtistSide(owner)])).toEqual([
      { ok: true },
      { ok: true },
    ]);
    expect(await workspacesOf(owner.userId)).toHaveLength(1);
    expect(await getActiveMembership(owner.userId)).toMatchObject({
      workspaceName: "Mara Voss",
      role: "owner",
    });
    expect(await getListenerProfile(owner.userId)).toEqual({ ...input, feedLearns: true });
    const [workspace] = await workspacesOf(owner.userId);
    const templates = await listMessageTemplates(workspace?.id ?? "");
    expect(templates.map(({ name, isDefault }) => [name, isDefault])).toEqual([
      ["A DJ I don't know", false],
      ["A friend", false],
      ["A label", false],
    ]);

    // Leaving the pool later takes the listener side only.
    const now = new Date();
    expect(await leavePool({ userId: owner.userId, signedInAt: now, now })).toEqual({
      ok: true,
      accountDeleted: false,
    });
    expect(await workspacesOf(owner.userId)).toHaveLength(1);
  });

  it("gets none once the account is deleted", async () => {
    const owner = await listenerOnly();
    await leavePool({ userId: owner.userId, signedInAt: new Date() });
    expect(await startArtistSide(owner)).toEqual({ ok: false, code: "account_gone" });
  });

  it("gets none while sign-up is closed", async () => {
    const owner = await listenerOnly();
    const settings = env();
    settings.ALLOW_SIGNUP = false;
    try {
      expect(await startArtistSide(owner)).toEqual({ ok: false, code: "signup_closed" });
    } finally {
      settings.ALLOW_SIGNUP = true;
    }
    expect(await workspacesOf(owner.userId)).toEqual([]);
  });
});
