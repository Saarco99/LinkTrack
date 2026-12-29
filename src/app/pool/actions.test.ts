import { beforeEach, expect, it, vi } from "vitest";
import { COMMENT_MAX } from "@/server/domain/pool-reactions";

const { findPoolListener, reactInPool, writeToArtist } = vi.hoisted(() => ({
  findPoolListener: vi.fn(),
  reactInPool: vi.fn(),
  writeToArtist: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ findPoolListener, requireListener: vi.fn() }));
vi.mock("@/server/services/listeners", () => ({
  leavePool: vi.fn(),
  saveListenerProfile: vi.fn(),
}));
vi.mock("@/server/services/pool-emails", () => ({ sendPoolEmails: vi.fn() }));
vi.mock("@/server/services/pool-reports", () => ({ reportTrack: vi.fn() }));
vi.mock("@/server/services/pool-results", () => ({ reactInPool, writeToArtist }));
vi.mock("@/server/services/workspaces", () => ({ startArtistSide: vi.fn() }));

const { contactAction, writeToArtistAction } = await import("./actions");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const empty = { comment: null, typed: null, answer: null };
function words(comment: string): FormData {
  const formData = new FormData();
  formData.set("comment", comment);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  findPoolListener.mockResolvedValue({ user: { id: "mara" } });
  reactInPool.mockResolvedValue(true);
  writeToArtist.mockResolvedValue("saved");
});

it("saves nothing without a listener, and keeps what was typed", async () => {
  findPoolListener.mockResolvedValue(null);
  expect(await writeToArtistAction(ID, empty, words("Great drop."))).toEqual({
    comment: null,
    typed: "Great drop.",
    answer: "gone",
  });
  expect(await contactAction(ID, { on: false, gone: false })).toEqual({ on: false, gone: true });
  expect(writeToArtist).not.toHaveBeenCalled();
  expect(reactInPool).not.toHaveBeenCalled();
});

it("saves a comment, and deletes it with an empty field", async () => {
  const saved = await writeToArtistAction(ID, empty, words(" Great\r\ndrop. "));
  expect(saved).toEqual({ comment: "Great\ndrop.", typed: null, answer: "saved" });
  expect(await writeToArtistAction(ID, saved, words("  "))).toEqual({
    ...empty,
    answer: "deleted",
  });
  expect(writeToArtist).toHaveBeenLastCalledWith({ userId: "mara", entryId: ID, comment: null });
});

it("refuses a comment that is too long, and says when an admin deleted one", async () => {
  const long = "a".repeat(COMMENT_MAX + 1);
  expect(await writeToArtistAction(ID, empty, words(long))).toMatchObject({
    typed: long,
    answer: "too_long",
  });
  expect(writeToArtist).not.toHaveBeenCalled();
  writeToArtist.mockResolvedValue("removed");
  expect(await writeToArtistAction(ID, empty, words("Hi."))).toMatchObject({ answer: "removed" });
});

it("turns contact on and off, and keeps the old answer when the track is gone", async () => {
  const on = await contactAction(ID, { on: false, gone: false });
  expect(on).toEqual({ on: true, gone: false });
  reactInPool.mockResolvedValue(false);
  expect(await contactAction(ID, on)).toEqual({ on: true, gone: true });
  expect(reactInPool).toHaveBeenLastCalledWith({
    userId: "mara",
    entryId: ID,
    reaction: "contact",
    on: false,
  });
});
