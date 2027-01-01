import { beforeEach, describe, expect, it, vi } from "vitest";
import { PRIVATE_POOL_NAME_MAX } from "@/server/domain/private-pool";

const { findPrivatePools, requirePrivatePools, pools, refresh } = vi.hoisted(() => ({
  findPrivatePools: vi.fn(),
  requirePrivatePools: vi.fn(),
  pools: {
    changePrivatePool: vi.fn(),
    closePrivatePool: vi.fn(),
    inviteToPrivatePool: vi.fn(),
    leavePrivatePool: vi.fn(),
    makePrivatePool: vi.fn(),
    setManager: vi.fn(),
    takeBackInvitation: vi.fn(),
    takeOutOfPrivatePool: vi.fn(),
  },
  refresh: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://linktrack.example.com" }) }));
vi.mock("@/server/auth/session", () => ({ findPrivatePools, requirePrivatePools }));
vi.mock("@/server/services/private-pools", () => pools);

const actions = await import("./actions");

const POOL = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const OTHER = "0c7c2d5e-94ab-4f6c-8a55-3f2f0d9b7e21";
const idle = { status: "idle" } as const;
const nova = { user: { id: "nova" }, membership: { workspaceId: "ws-1" } };
const mine = { userId: "nova", poolId: POOL };

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [name, value] of Object.entries(values)) formData.set(name, value);
  return formData;
}
const filled = () => form({ name: " Night Crew ", adders: "managers" });
const expectNothing = () => {
  for (const service of Object.values(pools)) expect(service).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.resetAllMocks();
  findPrivatePools.mockResolvedValue(nova);
  requirePrivatePools.mockResolvedValue(nova);
  for (const service of Object.values(pools)) service.mockResolvedValue(true);
  pools.makePrivatePool.mockResolvedValue({ ok: true, poolId: POOL });
  pools.inviteToPrivatePool.mockResolvedValue({ ok: true, token: "AAAAAAAAAAAAAAAAAAAAAA" });
});

describe("making a pool", () => {
  it("makes it in the artist's workspace and leads to the people", async () => {
    await expect(actions.makePoolAction(idle, filled())).rejects.toThrow(
      `to /pool/private/${POOL}/people?made=1`,
    );
    expect(pools.makePrivatePool).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      userId: "nova",
      name: "Night Crew",
      adders: "managers",
    });
  });

  it("keeps what was typed when something is wrong with it", async () => {
    for (const [name, error] of [
      ["", "required"],
      ["   ", "required"],
      ["x".repeat(PRIVATE_POOL_NAME_MAX + 1), "tooLong"],
    ] as const) {
      const state = await actions.makePoolAction(idle, form({ name, adders: "everybody" }));
      expect(state).toMatchObject({
        status: "error",
        refused: false,
        values: { name, adders: "everybody" },
        fieldErrors: { name: error },
      });
    }
    const unknown = await actions.makePoolAction(idle, form({ name: "Crew", adders: "nobody" }));
    expect(unknown).toMatchObject({ status: "error", fieldErrors: { adders: "required" } });
    expectNothing();
  });

  it("says so when the plan has no room, or the account no workspace", async () => {
    pools.makePrivatePool.mockResolvedValue({ ok: false, code: "full" });
    const refused = { status: "error", refused: true, fieldErrors: {} };
    expect(await actions.makePoolAction(idle, filled())).toMatchObject(refused);
    pools.makePrivatePool.mockClear();
    requirePrivatePools.mockResolvedValue({ ...nova, membership: null });
    expect(await actions.makePoolAction(idle, filled())).toMatchObject(refused);
    expect(pools.makePrivatePool).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

describe("changing a pool", () => {
  it("saves, and says when somebody else closed it", async () => {
    expect(await actions.changePoolAction(POOL, idle, filled())).toEqual({ status: "saved" });
    expect(pools.changePrivatePool).toHaveBeenCalledWith({
      ...mine,
      name: "Night Crew",
      adders: "managers",
    });
    pools.changePrivatePool.mockResolvedValue(false);
    expect(await actions.changePoolAction(POOL, idle, filled())).toMatchObject({ refused: true });
  });
});

describe("inviting", () => {
  it("answers with the link, that once", async () => {
    expect(await actions.inviteAction(POOL, idle, form({ forWhom: " Mara " }))).toEqual({
      status: "ready",
      url: "https://linktrack.example.com/join/AAAAAAAAAAAAAAAAAAAAAA",
      forWhom: "Mara",
    });
    expect(pools.inviteToPrivatePool).toHaveBeenCalledWith({ ...mine, forWhom: "Mara" });
    expect(await actions.inviteAction(POOL, idle, form({ forWhom: "" }))).toMatchObject({
      status: "ready",
      forWhom: null,
    });
  });

  it("keeps the name when it is too long or there is no room", async () => {
    const forWhom = "x".repeat(41);
    expect(await actions.inviteAction(POOL, idle, form({ forWhom }))).toMatchObject({
      status: "error",
      refused: false,
      forWhom,
      fieldErrors: { forWhom: "tooLong" },
    });
    expectNothing();
    pools.inviteToPrivatePool.mockResolvedValue({ ok: false, code: "full" });
    expect(await actions.inviteAction(POOL, idle, form({ forWhom: "Mara" }))).toMatchObject({
      status: "error",
      refused: true,
      forWhom: "Mara",
    });
  });
});

describe("the other presses", () => {
  it("do what they say as the person who pressed", async () => {
    expect(await actions.takeBackAction(POOL, OTHER)).toBe(true);
    expect(pools.takeBackInvitation).toHaveBeenCalledWith({ ...mine, inviteId: OTHER });
    expect(await actions.takeOutAction(POOL, OTHER)).toBe(true);
    expect(pools.takeOutOfPrivatePool).toHaveBeenCalledWith({ ...mine, otherId: OTHER });
    expect(await actions.setManagerAction(POOL, OTHER, true)).toBe(true);
    expect(pools.setManager).toHaveBeenCalledWith({ ...mine, otherId: OTHER, isManager: true });
    await expect(actions.leaveAction(POOL)).rejects.toThrow("to /pool/private?left=1");
    expect(pools.leavePrivatePool).toHaveBeenCalledWith(mine);
    await expect(actions.closePoolAction(POOL)).rejects.toThrow("to /pool/private?closed=1");
    expect(pools.closePrivatePool).toHaveBeenCalledWith(mine);
  });

  it("stay on the page and say so when nothing changed", async () => {
    for (const service of Object.values(pools)) service.mockResolvedValue(false);
    expect(await actions.takeBackAction(POOL, OTHER)).toBe(false);
    expect(await actions.takeOutAction(POOL, OTHER)).toBe(false);
    expect(await actions.setManagerAction(POOL, OTHER, false)).toBe(false);
    expect(await actions.leaveAction(POOL)).toBe(false);
    expect(await actions.closePoolAction(POOL)).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(5);
  });
});

it("does nothing for a visitor without private pools, or for an address that is none", async () => {
  const everything = async (poolId: string, otherId: string) => {
    expect(await actions.takeBackAction(poolId, otherId)).toBe(false);
    expect(await actions.takeOutAction(poolId, otherId)).toBe(false);
    expect(await actions.setManagerAction(poolId, otherId, true)).toBe(false);
    expect(await actions.leaveAction(poolId)).toBe(false);
    expect(await actions.closePoolAction(poolId)).toBe(false);
    expect(await actions.inviteAction(poolId, idle, form({ forWhom: "" }))).toMatchObject({
      refused: true,
    });
  };
  await everything("' or 1=1", OTHER);
  expect(await actions.changePoolAction("nowhere", idle, filled())).toMatchObject({
    refused: true,
  });
  expect(await actions.takeOutAction(POOL, "nobody")).toBe(false);
  findPrivatePools.mockResolvedValue(null);
  await everything(POOL, OTHER);
  expectNothing();
});
