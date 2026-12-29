import { beforeEach, describe, expect, it, vi } from "vitest";

// Next.js renders a signed-in page a second time to fill the browser's
// prefetch cache, and never waits for a database there. `io()` is how it says
// so: it only comes back in a render that somebody will see.
const { io, getSession, getActiveMembership, getListenerProfile, poolBlockReason, pool } =
  vi.hoisted(() => ({
    io: vi.fn(),
    getSession: vi.fn(),
    getActiveMembership: vi.fn(),
    getListenerProfile: vi.fn(),
    poolBlockReason: vi.fn(),
    /** Who the pool is open to is asked for real, with these settings. */
    pool: { POOL_MODE: "off", POOL_TESTERS: [] as string[] },
  }));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  env: () => pool,
}));
vi.mock("next/cache", () => ({ io }));
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock("@/server/auth/auth", () => ({ getAuth: () => ({ api: { getSession } }) }));
vi.mock("@/server/services/workspaces", () => ({ getActiveMembership }));
vi.mock("@/server/services/listeners", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/listeners")>()),
  getListenerProfile,
  poolBlockReason,
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));

const { findListener, findMember, findPoolListener, requireListener, requireMember } =
  await import("./session");

const someTime = () => new Promise((resolve) => setTimeout(resolve, 20));

const open = (mode: string, testers: string[] = []) =>
  Object.assign(pool, { POOL_MODE: mode, POOL_TESTERS: testers });

beforeEach(() => {
  vi.resetAllMocks();
  open("off");
  poolBlockReason.mockResolvedValue(null);
  getSession.mockResolvedValue({
    user: {
      id: "user",
      name: "Mara Voss",
      email: "mara@example.com",
      emailVerified: true,
      twoFactorEnabled: null,
    },
    session: { id: "session", createdAt: new Date(0) },
  });
  getActiveMembership.mockResolvedValue({ workspaceId: "workspace", role: "owner" });
});

describe("the signed-in member", () => {
  it("is looked up for a page that somebody opens", async () => {
    io.mockResolvedValue(undefined);
    expect(await findMember()).toMatchObject({
      user: { id: "user", twoFactorEnabled: false },
      membership: { workspaceId: "workspace" },
    });
    expect(getActiveMembership).toHaveBeenCalledWith("user");
  });

  it("is not looked up in a render that only fills the prefetch cache", async () => {
    io.mockReturnValue(new Promise(() => undefined));
    void findMember();
    await someTime();
    expect(io).toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });
});

describe("an account without a workspace", () => {
  beforeEach(() => {
    io.mockResolvedValue(undefined);
    getActiveMembership.mockResolvedValue(null);
    getListenerProfile.mockResolvedValue({ publicName: "Mara", role: "dj", genres: [] });
  });

  it("goes to the pool, or to a page that says so when it has no listener side", async () => {
    open("open");
    await expect(requireMember()).rejects.toThrow("redirect /pool");
    open("off");
    getListenerProfile.mockResolvedValue(null);
    await expect(requireMember()).rejects.toThrow("redirect /no-workspace");
    expect(await findMember()).toBeNull();
  });

  it("gets the pool only while it is open to their address", async () => {
    getListenerProfile.mockResolvedValue(null);
    open("testers", ["mara@example.com"]);
    expect(await requireListener()).toMatchObject({ profile: null, open: true });
    open("testers", ["jo@example.com"]);
    await expect(requireListener()).rejects.toThrow("not found");
    expect(await findListener()).toBeNull();
  });

  it("does not get in with an address that is not confirmed", async () => {
    getListenerProfile.mockResolvedValue(null);
    open("open");
    getSession.mockResolvedValue({
      user: { id: "user", name: "Mara Voss", email: "mara@example.com", emailVerified: false },
      session: { id: "session", createdAt: new Date(0) },
    });
    await expect(requireListener()).rejects.toThrow("not found");
    await expect(requireMember()).rejects.toThrow("redirect /no-workspace");
    expect(await findListener()).toBeNull();
  });

  it("keeps a listener's own settings and data after the pool closes", async () => {
    expect(await requireListener()).toMatchObject({
      profile: { publicName: "Mara" },
      open: false,
    });
    expect(await findListener()).toMatchObject({ open: false });
    await expect(requireMember()).rejects.toThrow("redirect /pool");
  });

  it("hears music only when the pool is open and it said who it is", async () => {
    expect(await findPoolListener()).toBeNull();
    open("open");
    expect(await findPoolListener()).toMatchObject({ profile: { publicName: "Mara" } });
    getListenerProfile.mockResolvedValue(null);
    expect(await findPoolListener()).toBeNull();
  });

  it("reads why it was blocked, and hears nothing", async () => {
    open("open");
    poolBlockReason.mockResolvedValue("Other people's music, twice.");
    expect(await requireListener()).toMatchObject({
      open: false,
      blocked: "Other people's music, twice.",
      profile: { publicName: "Mara" },
    });
    expect(await findPoolListener()).toBeNull();
  });

  it("has to sign in first, unless there is no pool to sign in for", async () => {
    open("open");
    getSession.mockResolvedValue(null);
    await expect(requireMember()).rejects.toThrow("redirect /sign-in");
    await expect(requireListener()).rejects.toThrow("redirect /sign-in");
    open("off");
    await expect(requireListener()).rejects.toThrow("not found");
    expect(await findListener()).toBeNull();
    expect(getListenerProfile).not.toHaveBeenCalled();
  });
});
