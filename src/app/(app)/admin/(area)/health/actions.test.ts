import { beforeEach, describe, expect, it, vi } from "vitest";

const { refresh, requireAdmin, sendTestAlert, setAlertsWanted } = vi.hoisted(() => ({
  refresh: vi.fn(),
  requireAdmin: vi.fn(),
  sendTestAlert: vi.fn(),
  setAlertsWanted: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/repositories/server-alerts", () => ({ setAlertsWanted }));
vi.mock("@/server/services/server-alerts", () => ({ sendTestAlert }));

const { saveAlertsWantedAction, sendTestAlertAction } = await import("./actions");

const form = (alerts: string) => {
  const data = new FormData();
  data.set("alerts", alerts);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } });
});

it("does nothing for someone who is not an admin", async () => {
  requireAdmin.mockRejectedValue(new Error("not found"));
  await expect(sendTestAlertAction()).rejects.toThrow("not found");
  await expect(saveAlertsWantedAction(form("off"))).rejects.toThrow("not found");
  expect(sendTestAlert).not.toHaveBeenCalled();
  expect(setAlertsWanted).not.toHaveBeenCalled();
});

describe("sendTestAlertAction", () => {
  it("emails the admin who asked, and says when it could not", async () => {
    sendTestAlert.mockResolvedValue({ ok: true });
    expect(await sendTestAlertAction()).toEqual({ status: "saved" });
    expect(sendTestAlert).toHaveBeenCalledExactlyOnceWith("admin-1");

    sendTestAlert.mockResolvedValue({ ok: false, code: "too_many" });
    expect(await sendTestAlertAction()).toMatchObject({ status: "error", formError: "too_many" });
  });
});

describe("saveAlertsWantedAction", () => {
  it("changes the setting of the admin who pressed, and nothing for a made-up value", async () => {
    await saveAlertsWantedAction(form("off"));
    expect(setAlertsWanted).toHaveBeenLastCalledWith("admin-1", false);
    await saveAlertsWantedAction(form("on"));
    expect(setAlertsWanted).toHaveBeenLastCalledWith("admin-1", true);
    await saveAlertsWantedAction(form("maybe"));
    expect(setAlertsWanted).toHaveBeenCalledTimes(2);
  });
});
