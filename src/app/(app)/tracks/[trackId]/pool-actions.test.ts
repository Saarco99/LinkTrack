import { beforeEach, expect, it, vi } from "vitest";
import { STATEMENT_VERSION } from "@/server/domain/pool";

const { requireMember, isThere, putInPool, setDownloads, setTakesMessages, takeOutOfPool } =
  vi.hoisted(() => ({
    requireMember: vi.fn(),
    isThere: vi.fn(),
    putInPool: vi.fn(),
    setDownloads: vi.fn(),
    setTakesMessages: vi.fn(),
    takeOutOfPool: vi.fn(),
  }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("@/server/services/listeners", () => ({ poolIsThereFor: isThere }));
vi.mock("@/server/services/pool", () => ({
  putInPool,
  setDownloads,
  setTakesMessages,
  takeOutOfPool,
}));

const { putInPoolAction, setDownloadsAction, setTakesMessagesAction, takeOutOfPoolAction } =
  await import("./pool-actions");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const idle = { status: "idle" } as const;

function form(fields: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [name, value] of Object.entries(fields)) formData.set(name, value);
  return formData;
}
const downloads = { downloads: "ask", downloadFile: "mp3" };
const filledIn = {
  mainGenre: "techno",
  days: "14",
  rights: String(STATEMENT_VERSION),
  ...downloads,
};

beforeEach(() => {
  vi.resetAllMocks();
  requireMember.mockResolvedValue({ user: { id: "nova" }, membership: { workspaceId: "ws-1" } });
  isThere.mockResolvedValue(true);
  putInPool.mockResolvedValue({ ok: true });
});

it("puts a track in with messages on or off, as the box says", async () => {
  expect(await putInPoolAction(ID, idle, form({ ...filledIn, messages: "yes" }))).toEqual(idle);
  expect(await putInPoolAction(ID, idle, form(filledIn))).toEqual(idle);
  const track = {
    workspaceId: "ws-1",
    trackId: ID,
    userId: "nova",
    genres: ["techno"],
    days: 14,
    bpm: null,
    musicalKey: null,
    ...downloads,
  };
  expect(putInPool.mock.calls).toEqual([
    [{ ...track, takesMessages: true }],
    [{ ...track, takesMessages: false }],
  ]);
});

it("keeps the box as it was when something else is missing", async () => {
  expect(
    await putInPoolAction(ID, idle, form({ ...filledIn, rights: "", messages: "yes" })),
  ).toMatchObject({ values: { messages: "yes" }, fieldErrors: { rights: "required" } });
  expect(putInPool).not.toHaveBeenCalled();
});

it("passes the tempo and the key on, and keeps what was typed when one is wrong", async () => {
  await putInPoolAction(ID, idle, form({ ...filledIn, bpm: " 124 ", musicalKey: " 8A " }));
  expect(putInPool).toHaveBeenCalledWith(expect.objectContaining({ bpm: 124, musicalKey: "8A" }));
  putInPool.mockClear();
  expect(
    await putInPoolAction(ID, idle, form({ ...filledIn, bpm: "12", musicalKey: "8A" })),
  ).toMatchObject({
    values: { bpm: "12", musicalKey: "8A" },
    fieldErrors: { bpm: "outOfRange" },
  });
  expect(putInPool).not.toHaveBeenCalled();
});

it("refuses a track without the statement about the rights and AI, and one with an older text", async () => {
  for (const rights of ["", "yes", String(STATEMENT_VERSION - 1)]) {
    expect(await putInPoolAction(ID, idle, form({ ...filledIn, rights }))).toMatchObject({
      fieldErrors: { rights: "required" },
    });
  }
  expect(putInPool).not.toHaveBeenCalled();
});

it("puts nothing in for somebody the pool is closed to", async () => {
  isThere.mockResolvedValue(false);
  expect(await putInPoolAction(ID, idle, form(filledIn))).toMatchObject({ problem: "not_found" });
  expect(putInPool).not.toHaveBeenCalled();
});

it("turns messages on and off, and takes a track out, in the own workspace only", async () => {
  // Also while the pool is closed: what is in can always be changed back.
  isThere.mockResolvedValue(false);
  await setTakesMessagesAction(ID, false);
  await setTakesMessagesAction(ID, true);
  await takeOutOfPoolAction(ID);
  expect(setTakesMessages.mock.calls).toEqual([
    ["ws-1", ID, false],
    ["ws-1", ID, true],
  ]);
  expect(takeOutOfPool.mock.calls).toEqual([["ws-1", ID]]);
});

it("ignores what the page never sends", async () => {
  await setTakesMessagesAction("not-an-id", true);
  // @ts-expect-error A Server Action gets whatever a browser sends.
  await setTakesMessagesAction(ID, "yes");
  await takeOutOfPoolAction("not-an-id");
  expect(setTakesMessages).not.toHaveBeenCalled();
  expect(takeOutOfPool).not.toHaveBeenCalled();
});

it("changes who may download a track that is in, also while the pool is closed", async () => {
  isThere.mockResolvedValue(false);
  setDownloads.mockResolvedValue(true);
  const everybody = { downloads: "everybody", downloadFile: "upload" };
  expect(await setDownloadsAction(ID, "idle", form(everybody))).toBe("saved");
  expect(setDownloads).toHaveBeenCalledExactlyOnceWith("ws-1", ID, everybody);

  expect(await setDownloadsAction("not-an-id", "idle", form(everybody))).toBe("error");
  expect(await setDownloadsAction(ID, "idle", form({ downloads: "friends" }))).toBe("error");
  expect(setDownloads).toHaveBeenCalledOnce();
  // The track left the pool meanwhile.
  setDownloads.mockResolvedValue(false);
  expect(await setDownloadsAction(ID, "saved", form(everybody))).toBe("error");
});

it("does nothing for somebody who is not a member", async () => {
  requireMember.mockRejectedValue(new Error("sign in"));
  await expect(putInPoolAction(ID, idle, form(filledIn))).rejects.toThrow("sign in");
  await expect(setTakesMessagesAction(ID, true)).rejects.toThrow("sign in");
  await expect(takeOutOfPoolAction(ID)).rejects.toThrow("sign in");
  await expect(setDownloadsAction(ID, "idle", form(downloads))).rejects.toThrow("sign in");
  expect(setDownloads).not.toHaveBeenCalled();
  expect(putInPool).not.toHaveBeenCalled();
  expect(setTakesMessages).not.toHaveBeenCalled();
  expect(takeOutOfPool).not.toHaveBeenCalled();
});
