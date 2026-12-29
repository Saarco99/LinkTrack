import { beforeEach, describe, expect, it, vi } from "vitest";

// Next.js renders a signed-in page a second time to fill the browser's
// prefetch cache, and never waits for a database there. `io()` is how it says
// so: it only comes back in a render that somebody will see.
const { io, getSession, getActiveMembership, getListenerProfile, poolIsOpenTo } = vi.hoisted(
  () => ({
    io: vi.fn(),
    getSession: vi.fn(),
    getActiveMembership: vi.fn(),
    getListenerProfile: vi.fn(),
    poolIsOpenTo: vi.fn(),
  }),
);
vi.mock("next/cache", () => ({ io }));
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock("@/server/auth/auth", () => ({ getAuth: () => ({ api: { getSession } }) }));
vi.mock("@/server/services/workspaces", () => ({ getActiveMembership }));
vi.mock("@/server/services/listeners", () => ({ getListenerProfile, poolIsOpenTo }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));

const { findListener, findMember, requireListener, requireMember } = await import("./session");

const someTime = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  vi.resetAllMocks();
  getSession.mockResolvedValue({
    user: { id: "user", name: "Mara Voss", email: "mara@example.com", twoFactorEnabled: null },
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

  it("goes to the pool, or to a page that says so while the pool is closed", async () => {
    poolIsOpenTo.mockReturnValue(true);
    await expect(requireMember()).rejects.toThrow("redirect /pool");
    poolIsOpenTo.mockReturnValue(false);
    await expect(requireMember()).rejects.toThrow("redirect /no-workspace");
    expect(await findMember()).toBeNull();
  });

  it("gets the pool only while it is open to their address", async () => {
    poolIsOpenTo.mockReturnValue(true);
    expect(await requireListener()).toMatchObject({ profile: { publicName: "Mara" } });
    expect(poolIsOpenTo).toHaveBeenCalledWith("mara@example.com");
    poolIsOpenTo.mockReturnValue(false);
    await expect(requireListener()).rejects.toThrow("not found");
    expect(await findListener()).toBeNull();
  });

  it("has to sign in first", async () => {
    getSession.mockResolvedValue(null);
    await expect(requireMember()).rejects.toThrow("redirect /sign-in");
    await expect(requireListener()).rejects.toThrow("redirect /sign-in");
    expect(await findListener()).toBeNull();
    expect(poolIsOpenTo).not.toHaveBeenCalled();
  });
});
