import { beforeEach, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { COMMENT_MAX } from "@/server/domain/pool-reactions";

const { findListener, findPoolListener, reactInPool, writeToArtist } = vi.hoisted(() => ({
  findListener: vi.fn(),
  findPoolListener: vi.fn(),
  reactInPool: vi.fn(),
  writeToArtist: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/server/auth/session", () => ({
  findListener,
  findPoolListener,
  requireListener: findListener,
}));
vi.mock("@/server/services/listeners", () => ({
  leavePool: vi.fn(),
  saveListenerProfile: vi.fn(),
}));
vi.mock("@/server/services/pool-emails", () => ({ sendPoolEmails: vi.fn() }));
vi.mock("@/server/services/pool-reports", () => ({ reportTrack: vi.fn() }));
vi.mock("@/server/services/pool-results", () => ({ reactInPool, writeToArtist }));
vi.mock("@/server/services/workspaces", () => ({ startArtistSide: vi.fn() }));

const { contactAction, takeBackAction, writeToArtistAction } = await import("./actions");

const write = async (...input: Parameters<typeof writeToArtistAction>) =>
  (await writeToArtistAction(...input)).state;
const contact = async (...input: Parameters<typeof contactAction>) =>
  (await contactAction(...input)).state;

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const empty = { comment: null, typed: null, answer: null };
function words(comment: string): FormData {
  const formData = new FormData();
  formData.set("comment", comment);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  findListener.mockResolvedValue({ user: { id: "mara" } });
  findPoolListener.mockResolvedValue({ user: { id: "mara" } });
  reactInPool.mockResolvedValue(true);
  writeToArtist.mockResolvedValue("saved");
});

it("saves nothing without a listener, and keeps what was typed", async () => {
  findPoolListener.mockResolvedValue(null);
  expect(await write(ID, empty, words("Great drop."))).toEqual({
    comment: null,
    typed: "Great drop.",
    answer: "gone",
  });
  expect(await contact(ID, { on: false, gone: false })).toEqual({ on: false, gone: true });
  expect(writeToArtist).not.toHaveBeenCalled();
  expect(reactInPool).not.toHaveBeenCalled();
});

it("saves a comment, and deletes it with an empty field", async () => {
  const saved = await write(ID, empty, words(" Great\r\ndrop. "));
  expect(saved).toEqual({ comment: "Great\ndrop.", typed: null, answer: "saved" });
  expect(await write(ID, saved, words("  "))).toEqual({
    ...empty,
    answer: "deleted",
  });
  expect(writeToArtist).toHaveBeenLastCalledWith({ userId: "mara", entryId: ID, comment: null });
});

it("refuses a comment that is too long, and says when an admin deleted one", async () => {
  const long = "a".repeat(COMMENT_MAX + 1);
  expect(await write(ID, empty, words(long))).toMatchObject({
    typed: long,
    answer: "too_long",
  });
  expect(writeToArtist).not.toHaveBeenCalled();
  writeToArtist.mockResolvedValue("removed");
  expect(await write(ID, empty, words("Hi."))).toMatchObject({ answer: "removed" });
});

it("turns contact on and off, and says when the track is gone", async () => {
  const on = await contact(ID, { on: false, gone: false });
  expect(on).toEqual({ on: true, gone: false });
  reactInPool.mockResolvedValue(false);
  expect(await contact(ID, { on: false, gone: false })).toEqual({ on: false, gone: true });
});

it("takes everything back while the pool is closed to this listener", async () => {
  findPoolListener.mockResolvedValue(null);
  const off = { userId: "mara", entryId: ID, reaction: "contact", on: false };
  const none = { userId: "mara", entryId: ID, comment: null };
  expect(await contact(ID, { on: true, gone: false })).toEqual({ on: false, gone: false });
  expect(reactInPool).toHaveBeenLastCalledWith(off);
  expect(await write(ID, { ...empty, comment: "Great drop." }, words(""))).toMatchObject({
    answer: "deleted",
  });
  expect(writeToArtist).toHaveBeenLastCalledWith(none);

  await takeBackAction(ID, "contact");
  await takeBackAction(ID, "comment");
  expect(reactInPool).toHaveBeenLastCalledWith(off);
  expect(reactInPool).toHaveBeenCalledTimes(2);
  expect(writeToArtist).toHaveBeenCalledTimes(2);
  await takeBackAction("not-an-id", "comment");
  expect(writeToArtist).toHaveBeenCalledTimes(2);
  await takeBackAction(ID, "likes");
  expect(reactInPool.mock.calls.slice(2)).toEqual([
    [{ userId: "mara", entryId: ID, reaction: "like", on: false }],
    [{ userId: "mara", entryId: ID, reaction: "wouldPlay", on: false }],
  ]);
});

it("keeps the words out of the log when the database refuses them", async () => {
  const log = vi.spyOn(logger, "error").mockImplementation(() => undefined);
  writeToArtist.mockRejectedValue(new Error("Failed query, params: A secret."));
  expect(await write(ID, empty, words("A secret."))).toEqual({
    comment: null,
    typed: "A secret.",
    answer: "failed",
  });
  expect(log).toHaveBeenCalledOnce();
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
});
