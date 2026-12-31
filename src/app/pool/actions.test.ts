import { beforeEach, expect, it, vi } from "vitest";

const {
  requireListener,
  findPoolListener,
  reactInPool,
  shareEmail,
  agreeToPromise,
  readFullTrackAccess,
} = vi.hoisted(() => ({
  agreeToPromise: vi.fn(),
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
vi.mock("@/server/services/pool-chats", () => ({ shareEmail }));
vi.mock("@/server/services/pool-emails", () => ({ sendPoolEmails: vi.fn() }));
vi.mock("@/server/services/pool-reports", () => ({ reportTrack: vi.fn() }));
vi.mock("@/server/services/pool-sound", () => ({ agreeToPromise, readFullTrackAccess }));
vi.mock("@/server/services/pool-results", () => ({ reactInPool }));
vi.mock("@/server/services/workspaces", () => ({ startArtistSide: vi.fn() }));

const {
  agreeToPromiseAction,
  fullTrackAccessAction,
  hideEmailAction,
  reactAction,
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

it("counts nothing without a listener, a track or a button of the page", async () => {
  expect(await react("not-an-id", nothing, pressed("like"))).toMatchObject({ gone: true });
  expect(await react(ID, nothing, pressed("contact"))).toMatchObject({ gone: true });
  findPoolListener.mockResolvedValue(null);
  expect(await react(ID, nothing, pressed("like"))).toMatchObject({ gone: true });
  expect(reactInPool).not.toHaveBeenCalled();
});

it("takes likes and the address back while the pool is closed to this listener", async () => {
  findPoolListener.mockResolvedValue(null);
  await takeBackLikesAction("not-an-id");
  await hideEmailAction("not-an-id");
  expect(reactInPool).not.toHaveBeenCalled();
  expect(shareEmail).not.toHaveBeenCalled();
  await takeBackLikesAction(ID);
  expect(reactInPool.mock.calls).toEqual([
    [{ userId: "mara", entryId: ID, reaction: "like", on: false }],
    [{ userId: "mara", entryId: ID, reaction: "wouldPlay", on: false }],
  ]);
  await hideEmailAction(ID);
  expect(shareEmail.mock.calls).toEqual([[{ userId: "mara", chatId: ID, on: false }]]);
});
