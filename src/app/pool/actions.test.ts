import { beforeEach, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { MESSAGE_MAX } from "@/server/domain/pool-chat";

const {
  requireListener,
  findPoolListener,
  reactInPool,
  shareEmail,
  agreeToPromise,
  readFullTrackAccess,
  askForDownload,
  readDownloadAccess,
  keepTrack,
  takeBackPresses,
} = vi.hoisted(() => ({
  agreeToPromise: vi.fn(),
  askForDownload: vi.fn(),
  keepTrack: vi.fn(),
  takeBackPresses: vi.fn(),
  readDownloadAccess: vi.fn(),
  readFullTrackAccess: vi.fn(),
  requireListener: vi.fn(),
  findPoolListener: vi.fn(),
  reactInPool: vi.fn(),
  shareEmail: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ findPoolListener, requireListener }));
vi.mock("@/server/services/listeners", () => ({
  leavePool: vi.fn(),
  saveListenerProfile: vi.fn(),
}));
vi.mock("@/server/services/pool-chats", () => ({ askForDownload, shareEmail }));
vi.mock("@/server/services/pool-downloads", () => ({ readDownloadAccess }));
vi.mock("@/server/services/pool-emails", () => ({ sendPoolEmails: vi.fn() }));
vi.mock("@/server/services/pool-history", () => ({
  clearHistory: vi.fn(),
  keepTrack,
  takeBackPresses,
}));
vi.mock("@/server/services/pool-reports", () => ({ reportTrack: vi.fn() }));
vi.mock("@/server/services/pool-sound", () => ({ agreeToPromise, readFullTrackAccess }));
vi.mock("@/server/services/pool-results", () => ({ reactInPool }));
vi.mock("@/server/services/workspaces", () => ({ startArtistSide: vi.fn() }));

const {
  agreeToPromiseAction,
  askForDownloadAction,
  downloadAccessAction,
  fullTrackAccessAction,
  hideEmailAction,
  keepTrackAction,
  reactAction,
  stopKeepingAction,
  takeBackLikesAction,
} = await import("./actions");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const nothing = { like: false, wouldPlay: false, gone: false };
function pressed(reaction: string): FormData {
  const formData = new FormData();
  formData.set("reaction", reaction);
  return formData;
}
const react = async (...input: Parameters<typeof reactAction>) =>
  (await reactAction(...input)).state;

beforeEach(() => {
  vi.resetAllMocks();
  requireListener.mockResolvedValue({ user: { id: "mara" } });
  findPoolListener.mockResolvedValue({ user: { id: "mara" } });
  reactInPool.mockResolvedValue(true);
});

it("turns a like on and off, and says when the track is gone", async () => {
  const on = await react(ID, nothing, pressed("like"));
  expect(on).toEqual({ ...nothing, like: true });
  expect(await react(ID, on, pressed("like"))).toEqual(nothing);
  expect(reactInPool.mock.calls.map(([input]) => input.on)).toEqual([true, false]);
  reactInPool.mockResolvedValue(false);
  expect(await react(ID, nothing, pressed("wouldPlay"))).toEqual({ ...nothing, gone: true });
});

it("takes the promise and tells of full tracks only for a listener", async () => {
  const access = { state: "used_up", until: new Date("2027-01-01T00:00:00Z") };
  readFullTrackAccess.mockResolvedValue(access);
  expect(await fullTrackAccessAction(ID)).toEqual(access);
  expect(readFullTrackAccess).toHaveBeenCalledExactlyOnceWith("mara", ID);
  expect(await fullTrackAccessAction("not-an-id")).toBeNull();
  expect(await agreeToPromiseAction()).toBe(true);
  expect(agreeToPromise).toHaveBeenCalledExactlyOnceWith("mara");

  findPoolListener.mockResolvedValue(null);
  expect(await fullTrackAccessAction(ID)).toBeNull();
  expect(await agreeToPromiseAction()).toBe(false);
  expect(readFullTrackAccess).toHaveBeenCalledOnce();
  expect(agreeToPromise).toHaveBeenCalledOnce();
});

it("asks an artist for a download, with a few words or none", async () => {
  askForDownload.mockResolvedValue({ ok: true, chatId: ID });
  expect(await askForDownloadAction(ID, "  For my set.\r\nThanks! ")).toBe("asked");
  expect(await askForDownloadAction(ID, " ")).toBe("asked");
  expect(askForDownload.mock.calls).toEqual([
    ["mara", { entryId: ID, words: "For my set.\nThanks!" }],
    ["mara", { entryId: ID, words: "" }],
  ]);
  askForDownload.mockResolvedValue({ ok: false, code: "wait" });
  expect(await askForDownloadAction(ID, "")).toBe("wait");
});

it("asks for no download with too many words, a bad id, or signed out", async () => {
  expect(await askForDownloadAction(ID, "a".repeat(MESSAGE_MAX + 1))).toBe("too_long");
  expect(await askForDownloadAction("not-an-id", "")).toBe("gone");
  // @ts-expect-error A Server Action gets whatever a browser sends.
  expect(await askForDownloadAction(ID, { words: "" })).toBe("too_long");
  expect(await downloadAccessAction("not-an-id")).toBeNull();
  findPoolListener.mockResolvedValue(null);
  expect(await askForDownloadAction(ID, "")).toBe("gone");
  expect(await downloadAccessAction(ID)).toBeNull();
  expect(askForDownload).not.toHaveBeenCalled();
  expect(readDownloadAccess).not.toHaveBeenCalled();
});

it("writes no words into the log when a question fails", async () => {
  const log = vi.spyOn(logger, "error").mockImplementation(() => logger);
  askForDownload.mockRejectedValue(new Error("insert failed: For my set."));
  expect(await askForDownloadAction(ID, "For my set.")).toBe("failed");
  expect(JSON.stringify(log.mock.calls)).not.toContain("For my set.");
  log.mockRestore();
});

it("tells a listener why a download did not start", async () => {
  const access = { state: "used_up", until: new Date("2027-01-01T00:00:00Z") };
  readDownloadAccess.mockResolvedValue(access);
  expect(await downloadAccessAction(ID)).toEqual(access);
  expect(readDownloadAccess).toHaveBeenCalledExactlyOnceWith("mara", ID);
});

it("counts nothing without a listener, a track or a button of the page", async () => {
  expect(await react("not-an-id", nothing, pressed("like"))).toMatchObject({ gone: true });
  expect(await react(ID, nothing, pressed("contact"))).toMatchObject({ gone: true });
  findPoolListener.mockResolvedValue(null);
  expect(await react(ID, nothing, pressed("like"))).toMatchObject({ gone: true });
  expect(reactInPool).not.toHaveBeenCalled();
});

it("keeps a track only for a listener, and says whether it was saved", async () => {
  keepTrack.mockResolvedValue(true);
  expect(await keepTrackAction(ID, true)).toBe(true);
  expect(keepTrack).toHaveBeenCalledExactlyOnceWith("mara", ID, true);
  expect(await keepTrackAction("not-an-id", true)).toBe(false);
  // @ts-expect-error A Server Action gets whatever a browser sends.
  expect(await keepTrackAction(ID, "yes")).toBe(false);
  findPoolListener.mockResolvedValue(null);
  expect(await keepTrackAction(ID, true)).toBe(false);
  expect(keepTrack).toHaveBeenCalledOnce();
});

it("takes likes, Keep and the address back while the pool is closed to this listener", async () => {
  findPoolListener.mockResolvedValue(null);
  await takeBackLikesAction("not-an-id");
  await stopKeepingAction("not-an-id");
  await hideEmailAction("not-an-id");
  expect(takeBackPresses).not.toHaveBeenCalled();
  expect(keepTrack).not.toHaveBeenCalled();
  expect(shareEmail).not.toHaveBeenCalled();
  await takeBackLikesAction(ID);
  expect(takeBackPresses.mock.calls).toEqual([["mara", ID]]);
  await stopKeepingAction(ID);
  expect(keepTrack.mock.calls).toEqual([["mara", ID, false]]);
  await hideEmailAction(ID);
  expect(shareEmail.mock.calls).toEqual([[{ userId: "mara", chatId: ID, on: false }]]);
});
