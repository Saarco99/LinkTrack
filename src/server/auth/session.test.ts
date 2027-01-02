import { beforeEach, describe, expect, it, vi } from "vitest";

// Next.js renders a signed-in page a second time to fill the browser's
// prefetch cache, and never waits for a database there. `io()` is how it says
// so: it only comes back in a render that somebody will see.
const {
  io,
  getSession,
  getActiveMembership,
  getListenerProfile,
  poolBlockReason,
  workspaceHasChat,
  isTester,
  sentToYouStanding,
  takesPartNow,
  pool,
} = vi.hoisted(() => ({
  io: vi.fn(),
  getSession: vi.fn(),
  getActiveMembership: vi.fn(),
  getListenerProfile: vi.fn(),
  poolBlockReason: vi.fn(),
  workspaceHasChat: vi.fn(),
  isTester: vi.fn(),
  sentToYouStanding: vi.fn(),
  takesPartNow: vi.fn(),
  /** Who the pool is open to is asked for real, with these settings. */
  pool: {
    POOL_MODE: "off",
    POOL_TESTERS: [] as string[],
    SENT_TO_YOU: "off",
    PRIVATE_POOLS: "off",
  },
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
vi.mock("@/server/services/pool-chats", () => ({ workspaceHasChat }));
vi.mock("@/server/repositories/testers", () => ({ isTester }));
vi.mock("@/server/repositories/private-pool-access", () => ({
  takesPartNow,
  privatePoolsAreOff: () => pool.PRIVATE_POOLS === "off",
}));
vi.mock("@/server/services/sent-to-you", () => ({
  sentToYouStanding,
  sentToYouIsOff: () => pool.SENT_TO_YOU === "off",
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));

const {
  findInbox,
  findInvited,
  findListener,
  findMember,
  findPoolListener,
  findPrivatePools,
  hasListenerSide,
  requireInbox,
  requireListener,
  requireMember,
  requirePrivatePools,
} = await import("./session");

const someTime = () => new Promise((resolve) => setTimeout(resolve, 20));

const open = (mode: string, testers: string[] = []) =>
  Object.assign(pool, { POOL_MODE: mode, POOL_TESTERS: testers });

beforeEach(() => {
  vi.resetAllMocks();
  open("off");
  pool.PRIVATE_POOLS = "off";
  takesPartNow.mockResolvedValue(false);
  poolBlockReason.mockResolvedValue(null);
  workspaceHasChat.mockResolvedValue(false);
  isTester.mockResolvedValue(false);
  sentToYouStanding.mockResolvedValue("off");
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

  it("gets in when an admin added the address, but never while the pool is off", async () => {
    getListenerProfile.mockResolvedValue(null);
    isTester.mockResolvedValue(true);
    open("testers");
    expect(await requireListener()).toMatchObject({ open: true });
    isTester.mockClear();
    open("off");
    await expect(requireListener()).rejects.toThrow("not found");
    expect(isTester).not.toHaveBeenCalled();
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

describe("somebody in private pools, to whom the feed is not open", () => {
  const profile = { publicName: "Mara", role: "dj", genres: [] };
  beforeEach(() => {
    io.mockResolvedValue(undefined);
    getActiveMembership.mockResolvedValue(null);
    getListenerProfile.mockResolvedValue(profile);
    pool.PRIVATE_POOLS = "open";
    takesPartNow.mockResolvedValue(true);
  });

  it("has a listener side and the private pools, and hears nothing of the feed", async () => {
    await expect(requireMember()).rejects.toThrow("redirect /pool");
    expect(await requireListener()).toMatchObject({ open: false, inPrivatePools: true });
    expect(await requirePrivatePools()).toMatchObject({ user: { id: "user" }, profile });
    expect(await findPrivatePools()).toMatchObject({ membership: null });
    expect(await findPoolListener()).toBeNull();
    expect(takesPartNow).toHaveBeenCalledWith("user");
  });

  it("has a listener account to switch to, until there is no pool and no profile", async () => {
    const signedIn = await requireListener();
    expect(await hasListenerSide(signedIn)).toBe(true);
    takesPartNow.mockResolvedValue(false);
    expect(await hasListenerSide(signedIn)).toBe(true);
    getListenerProfile.mockResolvedValue(null);
    expect(await hasListenerSide(signedIn)).toBe(false);
  });

  it("says who they are first", async () => {
    getListenerProfile.mockResolvedValue(null);
    await expect(requirePrivatePools()).rejects.toThrow("redirect /pool");
    expect(await findPrivatePools()).toBeNull();
    expect(await findInvited()).toMatchObject({ profile: null, inPrivatePools: true });
  });

  it("gets nothing of them when they are not there for the account, whatever the feed is", async () => {
    takesPartNow.mockResolvedValue(false);
    open("open");
    expect(await requireListener()).toMatchObject({ open: true, inPrivatePools: false });
    await expect(requirePrivatePools()).rejects.toThrow("not found");
    expect(await findPrivatePools()).toBeNull();
    // The page of an invitation says so, and sends nobody away.
    expect(await findInvited()).toMatchObject({ inPrivatePools: false });
  });

  it("has to sign in first, unless there are none on this server", async () => {
    getSession.mockResolvedValue(null);
    await expect(requirePrivatePools()).rejects.toThrow("redirect /sign-in");
    await expect(requireInbox()).rejects.toThrow("redirect /sign-in");
    expect(await findPrivatePools()).toBeNull();
    expect(await findInvited()).toBeNull();
    pool.PRIVATE_POOLS = "off";
    await expect(requirePrivatePools()).rejects.toThrow("not found");
  });
});

describe("the inbox", () => {
  beforeEach(() => {
    io.mockResolvedValue(undefined);
    getListenerProfile.mockResolvedValue(null);
  });

  it("is there for an artist without a listener side while the pool is open to them", async () => {
    open("open");
    expect(await requireInbox()).toMatchObject({
      user: { id: "user" },
      workspaceId: "workspace",
      listener: { profile: null, open: true },
    });
    expect(await findPoolListener()).toBeNull();
  });

  it("stays for an artist with a chat when the pool is closed to them, and nothing else does", async () => {
    await expect(requireInbox()).rejects.toThrow("not found");
    expect(await findInbox()).toBeNull();
    workspaceHasChat.mockResolvedValue(true);
    expect(await requireInbox()).toMatchObject({ workspaceId: "workspace", listener: null });
    expect(workspaceHasChat).toHaveBeenLastCalledWith("workspace");
    await expect(requireListener()).rejects.toThrow("not found");
    expect(await findPoolListener()).toBeNull();
  });

  it("is there for the promos sent to an artist, without anything of the pool", async () => {
    sentToYouStanding.mockResolvedValue("plan");
    await expect(requireInbox()).rejects.toThrow("not found");
    sentToYouStanding.mockResolvedValue("on");
    expect(await requireInbox()).toMatchObject({
      workspaceId: "workspace",
      listener: null,
      hasChats: false,
      sentToYou: "on",
    });
    expect(sentToYouStanding).toHaveBeenLastCalledWith("user", "workspace");
    await expect(requireListener()).rejects.toThrow("not found");
    expect(await findPoolListener()).toBeNull();
  });

  it("asks a signed-out visitor to sign in when this server has the list", async () => {
    getSession.mockResolvedValue(null);
    pool.SENT_TO_YOU = "open";
    await expect(requireInbox()).rejects.toThrow("redirect /sign-in");
    expect(await findInbox()).toBeNull();
    pool.SENT_TO_YOU = "off";
    await expect(requireInbox()).rejects.toThrow("not found");
  });

  it("is there for a listener without a workspace, also after a block", async () => {
    open("open");
    getActiveMembership.mockResolvedValue(null);
    getListenerProfile.mockResolvedValue({ publicName: "Mara", role: "dj", genres: [] });
    poolBlockReason.mockResolvedValue("Adverts.");
    expect(await findInbox()).toMatchObject({ workspaceId: null, listener: { open: false } });
  });

  it("is not there for an account with neither, or for nobody", async () => {
    getActiveMembership.mockResolvedValue(null);
    workspaceHasChat.mockResolvedValue(true);
    expect(await findInbox()).toBeNull();
    await expect(requireInbox()).rejects.toThrow("not found");
    getSession.mockResolvedValue(null);
    expect(await findInbox()).toBeNull();
    await expect(requireInbox()).rejects.toThrow("not found");
    open("open");
    await expect(requireInbox()).rejects.toThrow("redirect /sign-in");
  });
});
