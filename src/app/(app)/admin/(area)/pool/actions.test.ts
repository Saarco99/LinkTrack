import { beforeEach, describe, expect, it, vi } from "vitest";
import { idleFormState } from "@/lib/form";

const { requireAdmin, sendPoolEmails, decideAboutMessage, service, testers } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  sendPoolEmails: vi.fn(),
  decideAboutMessage: vi.fn(),
  service: {
    removeFromPool: vi.fn(),
    keepInPool: vi.fn(),
    putBackInPool: vi.fn(),
    blockFromPool: vi.fn(),
    unblockFromPool: vi.fn(),
  },
  testers: { addPoolTester: vi.fn(), removePoolTester: vi.fn() },
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", () => ({ after: (task: () => unknown) => task() }));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/services/pool-emails", () => ({ sendPoolEmails }));
vi.mock("@/server/services/pool-reports", () => service);
vi.mock("@/server/repositories/pool-testers", () => testers);
vi.mock("@/server/services/pool-message-reports", () => ({ decideAboutMessage }));

const actions = await import("./actions");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const artist = { address: "nova@example.com", name: "Nova" };
const listener = { address: "mara@example.com", name: "Mara", track: "Night Drive (demo)" };
const track = "Night Drive";

function withReason(reason: string): FormData {
  const formData = new FormData();
  formData.set("reason", reason);
  return formData;
}

function withEmail(email: string): FormData {
  const formData = new FormData();
  formData.set("email", email);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } });
});

it("does nothing for someone who is not an admin", async () => {
  requireAdmin.mockRejectedValue(new Error("not found"));
  const form = withReason("Not theirs.");
  for (const press of [
    () => actions.removeFromPoolAction(ID, idleFormState, form),
    () => actions.keepInPoolAction(ID),
    () => actions.putBackInPoolAction(ID),
    () => actions.blockFromPoolAction(ID, idleFormState, form),
    () => actions.unblockFromPoolAction(ID),
    () => actions.deleteMessageAction(ID, idleFormState, form),
    () => actions.keepMessageAction(ID),
    () => actions.addTesterAction(idleFormState, withEmail("mara@example.com")),
    () => actions.removeTesterAction(ID),
  ]) {
    await expect(press()).rejects.toThrow("not found");
  }
  for (const work of Object.values({ ...service, ...testers })) {
    expect(work).not.toHaveBeenCalled();
  }
  expect(decideAboutMessage).not.toHaveBeenCalled();
  expect(sendPoolEmails).not.toHaveBeenCalled();
});

describe("taking a track out", () => {
  it("gives the artist the reason, and the reporter only the decision", async () => {
    service.removeFromPool.mockResolvedValue({
      changed: true,
      track,
      owners: [artist],
      reporters: [listener],
    });
    expect(
      await actions.removeFromPoolAction(ID, idleFormState, withReason(" Not theirs. ")),
    ).toEqual({ status: "saved" });
    expect(service.removeFromPool).toHaveBeenCalledWith({
      trackId: ID,
      adminUserId: "admin-1",
      reason: "Not theirs.",
    });
    await vi.waitFor(() => expect(sendPoolEmails).toHaveBeenCalledTimes(2));
    expect(sendPoolEmails.mock.calls).toEqual([
      [[artist], { kind: "takenOut", track, reason: "Not theirs." }],
      [[listener], { kind: "decidedTakenOut", track: "Night Drive (demo)" }],
    ]);
  });

  it("needs a reason, and says when the track is gone", async () => {
    expect(await actions.removeFromPoolAction(ID, idleFormState, withReason(" "))).toMatchObject({
      status: "error",
      fieldErrors: { reason: "required" },
    });
    expect(service.removeFromPool).not.toHaveBeenCalled();
    service.removeFromPool.mockResolvedValue(null);
    expect(
      await actions.removeFromPoolAction(ID, idleFormState, withReason("Not theirs.")),
    ).toMatchObject({ status: "error", formError: "tooLate", values: { reason: "Not theirs." } });
    expect(sendPoolEmails).not.toHaveBeenCalled();
  });
});

it("says so when another admin took it out first", async () => {
  service.removeFromPool.mockResolvedValue({ changed: false, track, owners: [], reporters: [] });
  expect(
    await actions.removeFromPoolAction(ID, idleFormState, withReason("Not theirs.")),
  ).toMatchObject({ status: "error", formError: "tooLate" });
});

it("tells the reporters that a track stays, and the artist whether it is back", async () => {
  service.keepInPool.mockResolvedValue({ track, owners: [], reporters: [listener] });
  await actions.keepInPoolAction(ID);
  for (const isIn of [true, false]) {
    service.putBackInPool.mockResolvedValue({ track, owners: [artist], reporters: [], isIn });
    await actions.putBackInPoolAction(ID);
  }
  expect(sendPoolEmails.mock.calls).toEqual([
    [[listener], { kind: "decidedKept", track: "Night Drive (demo)" }],
    [[artist], { kind: "back", track }],
    [[artist], { kind: "mayReturn", track }],
  ]);
});

it("tells a blocked person once", async () => {
  service.blockFromPool.mockResolvedValueOnce(artist).mockResolvedValueOnce(null);
  await actions.blockFromPoolAction(ID, idleFormState, withReason("Again and again."));
  await actions.blockFromPoolAction(ID, idleFormState, withReason("Again and again."));
  expect(sendPoolEmails.mock.calls).toEqual([
    [[artist], { kind: "blocked", reason: "Again and again." }],
  ]);
});

describe("a reported message", () => {
  it("is deleted with a reason that only the writer reads", async () => {
    decideAboutMessage.mockResolvedValue({ writer: listener, reporter: artist });
    expect(
      await actions.deleteMessageAction(ID, idleFormState, withReason(" An advert. ")),
    ).toEqual({ status: "saved" });
    expect(decideAboutMessage).toHaveBeenCalledWith({
      reportId: ID,
      adminUserId: "admin-1",
      deleteBecause: "An advert.",
    });
    await vi.waitFor(() => expect(sendPoolEmails).toHaveBeenCalledTimes(2));
    expect(sendPoolEmails.mock.calls).toEqual([
      [[listener], { kind: "messageDeleted", reason: "An advert." }],
      [[artist], { kind: "messageGone" }],
    ]);
  });

  it("needs a reason, and says when another admin was first", async () => {
    expect(await actions.deleteMessageAction(ID, idleFormState, withReason(" "))).toMatchObject({
      fieldErrors: { reason: "required" },
    });
    expect(decideAboutMessage).not.toHaveBeenCalled();
    decideAboutMessage.mockResolvedValue(null);
    expect(
      await actions.deleteMessageAction(ID, idleFormState, withReason("An advert.")),
    ).toMatchObject({ formError: "tooLate", values: { reason: "An advert." } });
    expect(sendPoolEmails).not.toHaveBeenCalled();
  });

  it("can stay, and only the reporter hears about it", async () => {
    decideAboutMessage.mockResolvedValue({ writer: null, reporter: artist });
    await actions.keepMessageAction(ID);
    expect(sendPoolEmails.mock.calls).toEqual([[[artist], { kind: "messageStays" }]]);
  });
});

describe("testers", () => {
  it("are added by address, however it was pasted, and nobody gets an email", async () => {
    testers.addPoolTester.mockResolvedValue(true);
    expect(
      await actions.addTesterAction(idleFormState, withEmail(" Mara Voss <Mara@Example.com> ")),
    ).toEqual({ status: "saved" });
    expect(testers.addPoolTester).toHaveBeenCalledWith({
      email: "mara@example.com",
      adminUserId: "admin-1",
    });
    expect(sendPoolEmails).not.toHaveBeenCalled();
  });

  it("keeps what was typed when it is no address, or is on the list already", async () => {
    for (const typed of ["", "mara@example"]) {
      expect(await actions.addTesterAction(idleFormState, withEmail(typed))).toEqual({
        status: "error",
        values: { email: typed },
        fieldErrors: { email: "invalid" },
      });
    }
    expect(testers.addPoolTester).not.toHaveBeenCalled();
    testers.addPoolTester.mockResolvedValue(false);
    expect(
      await actions.addTesterAction(idleFormState, withEmail("mara@example.com")),
    ).toMatchObject({ status: "error", fieldErrors: { email: "already" } });
  });

  it("are taken off by id", async () => {
    await actions.removeTesterAction("not-an-id");
    expect(testers.removePoolTester).not.toHaveBeenCalled();
    await actions.removeTesterAction(ID);
    expect(testers.removePoolTester).toHaveBeenCalledWith({ id: ID, adminUserId: "admin-1" });
  });
});
