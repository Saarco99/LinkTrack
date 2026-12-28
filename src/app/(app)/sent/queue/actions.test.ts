import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_NEXT } from "./queue-state";

const { requireMember, markAssistedSent, copyAssistedMessage, checkAssisted } = vi.hoisted(() => ({
  checkAssisted: vi.fn(),
  requireMember: vi.fn(),
  markAssistedSent: vi.fn(),
  copyAssistedMessage: vi.fn(),
}));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("@/server/repositories/assisted-queue", () => ({
  checkAssisted,
  markAssistedSent,
  removeFromAssistedQueue: vi.fn(),
}));
vi.mock("@/server/services/assisted-queue", () => ({ copyAssistedMessage }));

const { checkAssistedAction, markSentAndCopyNextAction } = await import("./actions");

const ANA = "0b6c4f5e-3a8f-4d4b-9a51-1f1c2d3e4f50";
const BEN = "1c7d5a6f-4b9a-4e5c-8b62-2a2d3e4f5a61";
const CLEO = "2d8e6b70-5cab-4f6d-9c73-3b3e4f5a6b72";
const DORA = "3e9f7c81-6dbc-4a7e-8d84-4c4f5a6b7c83";

beforeEach(() => {
  vi.clearAllMocks();
  requireMember.mockResolvedValue({ user: { id: "nova" }, membership: { workspaceId: "ws-1" } });
  markAssistedSent.mockResolvedValue({ ok: true });
  copyAssistedMessage.mockResolvedValue({ ok: true, text: "Hi", profileUrl: null });
});

describe("markSentAndCopyNextAction", () => {
  it("marks one message and copies only the next, in the member's workspace", async () => {
    expect(await markSentAndCopyNextAction(ANA, [BEN, CLEO])).toEqual({
      sent: { ok: true },
      passed: [],
      next: { messageId: BEN, text: "Hi" },
    });
    expect(markAssistedSent.mock.calls).toEqual([["ws-1", ANA, "nova"]]);
    expect(copyAssistedMessage.mock.calls).toEqual([["ws-1", BEN]]);
  });

  it("copies nothing when the message could not be marked", async () => {
    markAssistedSent.mockResolvedValue({ ok: false, error: "not_waiting" });
    expect(await markSentAndCopyNextAction(ANA, [BEN])).toEqual({
      sent: { ok: false, error: "not_waiting" },
      passed: [],
      next: null,
    });
    expect(copyAssistedMessage).not.toHaveBeenCalled();
  });

  it("passes over people who cannot get theirs any more, and says why", async () => {
    copyAssistedMessage
      .mockResolvedValueOnce({ ok: false, error: "opted_out" })
      .mockResolvedValueOnce({ ok: false, error: "link_expired" });
    expect(await markSentAndCopyNextAction(ANA, [BEN, CLEO, DORA])).toEqual({
      sent: { ok: true },
      passed: [
        { messageId: BEN, error: "opted_out" },
        { messageId: CLEO, error: "link_expired" },
      ],
      next: { messageId: DORA, text: "Hi" },
    });
  });

  it("still says that the first one is marked when the next cannot be prepared", async () => {
    copyAssistedMessage.mockRejectedValue(new Error("database away"));
    expect(await markSentAndCopyNextAction(ANA, [BEN, CLEO])).toEqual({
      sent: { ok: true },
      passed: [{ messageId: BEN, error: "unexpected" }],
      next: null,
    });
    expect(copyAssistedMessage).toHaveBeenCalledTimes(1);
  });

  it("does nothing with ids that are not ids, or with too many", async () => {
    const refused = { sent: { ok: false, error: "not_found" }, passed: [], next: null };
    expect(await markSentAndCopyNextAction(ANA, ["../x"])).toEqual(refused);
    expect(await markSentAndCopyNextAction(ANA, Array(MAX_NEXT + 1).fill(BEN))).toEqual(refused);
    expect(markAssistedSent).not.toHaveBeenCalled();
  });

  it("does nothing for someone who is not signed in", async () => {
    requireMember.mockRejectedValue(new Error("not signed in"));
    await expect(markSentAndCopyNextAction(ANA, [BEN])).rejects.toThrow("not signed in");
    expect(markAssistedSent).not.toHaveBeenCalled();
  });
});

describe("checkAssistedAction", () => {
  it("looks in the member's workspace, and marks nothing", async () => {
    checkAssisted.mockResolvedValue({ ok: false, error: "not_waiting", name: "Ana" });
    expect(await checkAssistedAction(ANA)).toEqual({
      ok: false,
      error: "not_waiting",
      name: "Ana",
    });
    expect(checkAssisted.mock.calls).toEqual([["ws-1", ANA]]);
    expect(markAssistedSent).not.toHaveBeenCalled();
  });

  it("knows nothing about an id that is not one", async () => {
    expect(await checkAssistedAction("../x")).toEqual({ ok: false, error: "not_found", name: "" });
    expect(checkAssisted).not.toHaveBeenCalled();
  });
});
