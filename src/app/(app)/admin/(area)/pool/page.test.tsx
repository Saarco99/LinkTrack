import { beforeEach, expect, it, vi } from "vitest";

const { requireAdmin, listReportedTracks, hasPoolTesters, pool } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listReportedTracks: vi.fn(),
  hasPoolTesters: vi.fn(),
  pool: { POOL_MODE: "off" },
}));
vi.mock("@/lib/env", () => ({ env: () => pool }));
vi.mock("next-intl/server", () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
  getFormatter: () => Promise.resolve({}),
}));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/services/pool-reports", () => ({ listReportedTracks }));
vi.mock("@/server/services/pool-message-reports", () => ({
  listReportedMessages: () => Promise.resolve({ messages: [], hasMore: false }),
}));
vi.mock("@/server/services/pool-sound", () => ({ listHeavyLoaders: () => Promise.resolve([]) }));
vi.mock("@/server/repositories/pool-testers", () => ({ hasPoolTesters }));
vi.mock("./actions", () => ({}));
vi.mock("./testers", () => ({ PoolTesters: () => null }));

const { default: AdminPoolPage } = await import("./page");
const { PoolTesters } = await import("./testers");

const open = (show?: string) =>
  AdminPoolPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve(show ? { show } : {}),
  });

beforeEach(() => {
  vi.resetAllMocks();
  listReportedTracks.mockResolvedValue({ tracks: [], hasMore: false });
  hasPoolTesters.mockResolvedValue(false);
});

it("has the testers while the pool is for them", async () => {
  pool.POOL_MODE = "testers";
  expect(await open("testers")).toMatchObject({ type: PoolTesters, props: { inUse: true } });
  expect(listReportedTracks).not.toHaveBeenCalled();
});

it.each(["off", "open"])("keeps the addresses within reach while it is %s", async (mode) => {
  pool.POOL_MODE = mode;
  hasPoolTesters.mockResolvedValue(true);
  expect(await open("testers")).toMatchObject({ type: PoolTesters, props: { inUse: false } });
});

it.each(["off", "open"])(
  "shows the reports instead while it is %s and nobody is on the list",
  async (mode) => {
    pool.POOL_MODE = mode;
    expect((await open("testers")).type).not.toBe(PoolTesters);
    expect(listReportedTracks).toHaveBeenCalledWith({ waiting: true, page: 1 });
  },
);

it("is for admins only", async () => {
  pool.POOL_MODE = "testers";
  requireAdmin.mockRejectedValue(new Error("not found"));
  await expect(open("testers")).rejects.toThrow("not found");
});
