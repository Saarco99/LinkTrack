import { beforeEach, describe, expect, it, vi } from "vitest";

const { findInvited, joinPrivatePool, agreeToPromise, refresh, jar, sent } = vi.hoisted(() => ({
  findInvited: vi.fn(),
  joinPrivatePool: vi.fn(),
  agreeToPromise: vi.fn(),
  refresh: vi.fn(),
  jar: { set: vi.fn() },
  sent: { headers: new Headers() },
}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/headers", () => ({ cookies: async () => jar, headers: async () => sent.headers }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));
vi.mock("@/server/auth/session", () => ({ findInvited }));
vi.mock("@/server/services/pool-sound", () => ({ agreeToPromise }));
vi.mock("@/server/services/private-pools", () => ({ joinPrivatePool }));

const { joinAction, keepInvitationAction } = await import("./actions");

const TOKEN = "AAAAAAAAAAAAAAAAAAAAAA";
const idle = { status: "idle" } as const;
const mara = { user: { id: "mara" }, profile: { publicName: "Mara" }, inPrivatePools: true };
const IN_THE_POOL = "/pool/private/pool-1?joined=1";
/** The browser sends the form by itself while the page's scripts are not there. */
const WITHOUT_SCRIPTS = { "content-type": "multipart/form-data; boundary=x" };
/** Where the form goes, as a new document: the strict CSP of the page ends with it. */
const leave = (to: string) => ({ status: "leave", to });

function form(values: Record<string, string> = {}): FormData {
  const formData = new FormData();
  for (const [name, value] of Object.entries(values)) formData.set(name, value);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  sent.headers = new Headers();
  findInvited.mockResolvedValue(mara);
  joinPrivatePool.mockResolvedValue({ ok: true, poolId: "pool-1" });
});

describe("somebody who is not signed in", () => {
  it("keeps the invitation in the browser and leads to the form they picked", async () => {
    expect(await keepInvitationAction(TOKEN, idle, form({ way: "sign-up" }))).toEqual(
      leave("/sign-up/listener?invited=1"),
    );
    expect(await keepInvitationAction(TOKEN, idle, form({ way: "sign-in" }))).toEqual(
      leave("/sign-in"),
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

  it("sends the browser on itself while the page has no scripts", async () => {
    sent.headers = new Headers(WITHOUT_SCRIPTS);
    await expect(keepInvitationAction(TOKEN, idle, form({ way: "sign-in" }))).rejects.toThrow(
      "to /sign-in",
    );
    expect(jar.set).toHaveBeenCalledOnce();
  });

  it("keeps it for encrypted pages alone where the site has them", async () => {
    sent.headers = new Headers({ "x-forwarded-proto": "https" });
    await keepInvitationAction(TOKEN, idle, form());
    expect(jar.set.mock.calls[0]?.[2]).toMatchObject({ secure: true });
  });

  it("keeps nothing that is no invitation", async () => {
    expect(await keepInvitationAction("../admin", idle, form())).toMatchObject({ status: "leave" });
    expect(jar.set).not.toHaveBeenCalled();
  });

  it("signs in first when they were signed out while the page was open", async () => {
    findInvited.mockResolvedValue(null);
    expect(await joinAction(TOKEN, idle, form())).toEqual(leave("/sign-in"));
    expect(jar.set).toHaveBeenCalledOnce();
    expect(joinPrivatePool).not.toHaveBeenCalled();
  });
});

describe("joining", () => {
  it("lets a listener in and keeps the promise under the button", async () => {
    expect(await joinAction(TOKEN, idle, form())).toEqual(leave(IN_THE_POOL));
    expect(joinPrivatePool).toHaveBeenCalledWith({
      userId: "mara",
      token: TOKEN,
      newListener: null,
    });
    expect(agreeToPromise).toHaveBeenCalledWith("mara");
  });

  it("sends the browser on itself while the page has no scripts", async () => {
    sent.headers = new Headers(WITHOUT_SCRIPTS);
    await expect(joinAction(TOKEN, idle, form())).rejects.toThrow(`to ${IN_THE_POOL}`);
    expect(agreeToPromise).toHaveBeenCalledOnce();
  });

  it("asks somebody without a listener side for a name and what they do", async () => {
    findInvited.mockResolvedValue({ ...mara, profile: null });
    const wrong = await joinAction(TOKEN, idle, form({ publicName: " ", role: "dj" }));
    expect(wrong).toMatchObject({
      status: "error",
      values: { publicName: " ", role: "dj" },
      fieldErrors: { publicName: "required" },
    });
    expect(joinPrivatePool).not.toHaveBeenCalled();

    const filled = form({ publicName: "Mara", role: "dj" });
    expect(await joinAction(TOKEN, idle, filled)).toEqual(leave(IN_THE_POOL));
    expect(joinPrivatePool).toHaveBeenCalledWith({
      userId: "mara",
      token: TOKEN,
      newListener: { publicName: "Mara", role: "dj", genres: [] },
    });
  });

  // Also for somebody who was taken out: the page shows them the invitation all the same.
  it("says so when the link lets them in no more", async () => {
    joinPrivatePool.mockResolvedValue({ ok: false, code: "invalid" });
    expect(await joinAction(TOKEN, idle, form())).toEqual({ status: "refused" });
    expect(refresh).not.toHaveBeenCalled();
    expect(agreeToPromise).not.toHaveBeenCalled();
  });

  it("reads the page again when it is about the account", async () => {
    joinPrivatePool.mockResolvedValue({ ok: false, code: "not_there" });
    expect(await joinAction(TOKEN, idle, form())).toEqual({ status: "refused" });
    expect(refresh).toHaveBeenCalledOnce();
    expect(agreeToPromise).not.toHaveBeenCalled();
  });
});
