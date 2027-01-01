import { beforeEach, describe, expect, it, vi } from "vitest";

const { findInvited, pools, saveListenerProfile, agreeToPromise, refresh, jar, sent } = vi.hoisted(
  () => ({
    findInvited: vi.fn(),
    pools: { joinPrivatePool: vi.fn(), readInvitation: vi.fn() },
    saveListenerProfile: vi.fn(),
    agreeToPromise: vi.fn(),
    refresh: vi.fn(),
    jar: { set: vi.fn() },
    sent: { headers: new Headers() },
  }),
);
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/headers", () => ({ cookies: async () => jar, headers: async () => sent.headers }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));
vi.mock("@/server/auth/session", () => ({ findInvited }));
vi.mock("@/server/services/listeners", () => ({ saveListenerProfile }));
vi.mock("@/server/services/pool-sound", () => ({ agreeToPromise }));
vi.mock("@/server/services/private-pools", () => pools);

const { joinAction, keepInvitationAction } = await import("./actions");

const TOKEN = "AAAAAAAAAAAAAAAAAAAAAA";
const idle = { status: "idle" } as const;
const mara = { user: { id: "mara" }, profile: { publicName: "Mara" }, inPrivatePools: true };
const IN_THE_POOL = "to /pool/private/pool-1?joined=1";

function form(values: Record<string, string> = {}): FormData {
  const formData = new FormData();
  for (const [name, value] of Object.entries(values)) formData.set(name, value);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  sent.headers = new Headers();
  findInvited.mockResolvedValue(mara);
  pools.readInvitation.mockResolvedValue({ poolId: "pool-1" });
  pools.joinPrivatePool.mockResolvedValue({ ok: true, poolId: "pool-1" });
});

describe("somebody who is not signed in", () => {
  it("keeps the invitation in the browser and leads to the form they picked", async () => {
    await expect(keepInvitationAction(TOKEN, form({ way: "sign-up" }))).rejects.toThrow(
      "to /sign-up/listener?invited=1",
    );
    await expect(keepInvitationAction(TOKEN, form({ way: "sign-in" }))).rejects.toThrow(
      "to /sign-in",
    );
    expect(jar.set).toHaveBeenCalledTimes(2);
    expect(jar.set).toHaveBeenCalledWith("linktrack-invitation", TOKEN, {
      path: "/",
      httpOnly: true,
      maxAge: 86_400,
      sameSite: "lax",
      secure: false,
    });
  });

  it("keeps it for encrypted pages alone where the site has them", async () => {
    sent.headers = new Headers({ "x-forwarded-proto": "https" });
    await expect(keepInvitationAction(TOKEN, form())).rejects.toThrow("to /sign-up");
    expect(jar.set.mock.calls[0]?.[2]).toMatchObject({ secure: true });
  });

  it("keeps nothing that is no invitation", async () => {
    await expect(keepInvitationAction("../admin", form())).rejects.toThrow("to /sign-up");
    expect(jar.set).not.toHaveBeenCalled();
  });

  it("signs in first when they were signed out while the page was open", async () => {
    findInvited.mockResolvedValue(null);
    await expect(joinAction(TOKEN, idle, form())).rejects.toThrow("to /sign-in");
    expect(jar.set).toHaveBeenCalledOnce();
    expect(pools.joinPrivatePool).not.toHaveBeenCalled();
  });
});

describe("joining", () => {
  it("lets a listener in and keeps the promise under the button", async () => {
    await expect(joinAction(TOKEN, idle, form())).rejects.toThrow(IN_THE_POOL);
    expect(pools.joinPrivatePool).toHaveBeenCalledWith({ userId: "mara", token: TOKEN });
    expect(agreeToPromise).toHaveBeenCalledWith("mara");
    expect(saveListenerProfile).not.toHaveBeenCalled();
  });

  it("asks somebody without a listener side for a name and what they do", async () => {
    findInvited.mockResolvedValue({ ...mara, profile: null });
    const wrong = await joinAction(TOKEN, idle, form({ publicName: " ", role: "dj" }));
    expect(wrong).toMatchObject({
      status: "error",
      values: { publicName: " ", role: "dj" },
      fieldErrors: { publicName: expect.anything() },
    });
    expect(saveListenerProfile).not.toHaveBeenCalled();
    expect(pools.joinPrivatePool).not.toHaveBeenCalled();

    await expect(joinAction(TOKEN, idle, form({ publicName: "Mara", role: "dj" }))).rejects.toThrow(
      IN_THE_POOL,
    );
    expect(saveListenerProfile).toHaveBeenCalledWith("mara", {
      publicName: "Mara",
      role: "dj",
      genres: [],
    });
  });

  it("makes no listener side for an account that cannot come in, or a link that is over", async () => {
    const values = form({ publicName: "Mara", role: "dj" });
    findInvited.mockResolvedValue({ ...mara, profile: null, inPrivatePools: false });
    expect(await joinAction(TOKEN, idle, values)).toEqual(idle);
    findInvited.mockResolvedValue({ ...mara, profile: null });
    pools.readInvitation.mockResolvedValue(null);
    expect(await joinAction(TOKEN, idle, values)).toEqual(idle);
    expect(saveListenerProfile).not.toHaveBeenCalled();
    expect(pools.joinPrivatePool).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("reads the page again when the last place went in the meantime", async () => {
    pools.joinPrivatePool.mockResolvedValue({ ok: false, code: "invalid" });
    expect(await joinAction(TOKEN, idle, form())).toEqual(idle);
    expect(refresh).toHaveBeenCalledOnce();
    expect(agreeToPromise).not.toHaveBeenCalled();
  });
});
