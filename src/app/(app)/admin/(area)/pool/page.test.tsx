import { beforeEach, expect, it, vi } from "vitest";

const { requireAdmin, listReportedTracks } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listReportedTracks: vi.fn(),
}));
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
vi.mock("./actions", () => ({}));

const { default: AdminPoolPage } = await import("./page");

const open = (show?: string) =>
  AdminPoolPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve(show ? { show } : {}),
  });

beforeEach(() => {
  vi.resetAllMocks();
  listReportedTracks.mockResolvedValue({ tracks: [], hasMore: false });
});

it("shows what waits, also for the old address of the testers", async () => {
  for (const show of [undefined, "testers"]) {
    await open(show);
    expect(listReportedTracks).toHaveBeenLastCalledWith({ waiting: true, page: 1 });
  }
  await open("decided");
  expect(listReportedTracks).toHaveBeenLastCalledWith({ waiting: false, page: 1 });
});

it("is for admins only", async () => {
  requireAdmin.mockRejectedValue(new Error("not found"));
  await expect(open()).rejects.toThrow("not found");
  expect(listReportedTracks).not.toHaveBeenCalled();
});
