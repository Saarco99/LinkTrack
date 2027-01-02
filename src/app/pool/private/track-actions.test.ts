import { beforeEach, describe, expect, it, vi } from "vitest";
import { STATEMENT_VERSION } from "@/server/domain/pool";

const { findPrivatePools, requirePrivatePools, tracks, whyNoPrivateDownload, countNew, refresh } =
  vi.hoisted(() => ({
    findPrivatePools: vi.fn(),
    requirePrivatePools: vi.fn(),
    tracks: {
      addTrackToPrivatePool: vi.fn(),
      markPrivateTracksSeen: vi.fn(),
      setPrivateLike: vi.fn(),
      takeTrackOut: vi.fn(),
    },
    whyNoPrivateDownload: vi.fn(),
    countNew: vi.fn(),
    refresh: vi.fn(),
  }));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));
vi.mock("@/server/auth/session", () => ({ findPrivatePools, requirePrivatePools }));
vi.mock("@/server/services/private-pool-tracks", () => tracks);
vi.mock("@/server/services/private-pool-downloads", () => ({ whyNoPrivateDownload }));
vi.mock("@/server/services/pool-news", () => ({ countNew }));

const {
  addTrackAction,
  likeTrackAction,
  privateDownloadAccessAction,
  seenTracksAction,
  takeTrackOutAction,
} = await import("./track-actions");

const POOL = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const TRACK = "0c7c2d5e-94ab-4f6c-8a55-3f2f0d9b7e21";
const idle = { status: "idle" } as const;
const nova = { user: { id: "nova" }, membership: { workspaceId: "ws-1" } };
const RIGHTS = String(STATEMENT_VERSION);

/** As the form sends it, with "No, they can only listen" chosen at first. */
function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [name, value] of Object.entries({ downloads: "nobody", ...values }))
    formData.set(name, value);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  findPrivatePools.mockResolvedValue(nova);
  requirePrivatePools.mockResolvedValue(nova);
  tracks.addTrackToPrivatePool.mockResolvedValue({ ok: true });
  tracks.setPrivateLike.mockResolvedValue(true);
  tracks.takeTrackOut.mockResolvedValue(true);
});

describe("adding a track", () => {
  it("adds the artist's own track with what they agreed to, and leads back to the pool", async () => {
    await expect(
      addTrackAction(POOL, idle, form({ track: TRACK, rights: RIGHTS })),
    ).rejects.toThrow(`to /pool/private/${POOL}?added=${TRACK}`);
    expect(tracks.addTrackToPrivatePool).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      userId: "nova",
      poolId: POOL,
      trackId: TRACK,
      statementVersion: STATEMENT_VERSION,
      downloadFile: null,
    });
  });

  it("lets people there download it only when the artist chose a file", async () => {
    const choose = (downloads: string) =>
      addTrackAction(POOL, idle, form({ track: TRACK, rights: RIGHTS, downloads }));
    for (const file of ["mp3", "upload"]) {
      await expect(choose(file)).rejects.toThrow("to /pool/private/");
      expect(tracks.addTrackToPrivatePool).toHaveBeenLastCalledWith(
        expect.objectContaining({ downloadFile: file }),
      );
    }
    tracks.addTrackToPrivatePool.mockClear();
    for (const downloads of ["", "everybody"]) {
      expect(await choose(downloads)).toMatchObject({
        values: { track: TRACK, downloads },
        fieldErrors: { downloads: "invalidChoice" },
      });
    }
    expect(tracks.addTrackToPrivatePool).not.toHaveBeenCalled();
  });

  it("asks for a track and for the statement, and keeps what was chosen", async () => {
    expect(await addTrackAction(POOL, idle, form({ track: "", rights: RIGHTS }))).toMatchObject({
      status: "error",
      problem: null,
      values: { track: "", rights: RIGHTS },
      fieldErrors: { track: "required" },
    });
    // A box without a tick is not in the form at all.
    expect(await addTrackAction(POOL, idle, form({ track: TRACK }))).toMatchObject({
      fieldErrors: { rights: "required" },
    });
    for (const rights of ["", "on"]) {
      expect(await addTrackAction(POOL, idle, form({ track: TRACK, rights }))).toMatchObject({
        values: { track: TRACK },
        fieldErrors: { rights: "required" },
      });
    }
    expect(tracks.addTrackToPrivatePool).not.toHaveBeenCalled();
  });

  it("tells somebody who agreed to an older text that there is a new one", async () => {
    tracks.addTrackToPrivatePool.mockResolvedValue({ ok: false, code: "statement" });
    const rights = String(STATEMENT_VERSION - 1);
    expect(await addTrackAction(POOL, idle, form({ track: TRACK, rights }))).toMatchObject({
      problem: "statement",
      values: { track: TRACK, rights },
      fieldErrors: {},
    });
    expect(tracks.addTrackToPrivatePool).toHaveBeenCalledWith(
      expect.objectContaining({ statementVersion: STATEMENT_VERSION - 1 }),
    );
    // With the text that they have to read.
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("says why it did not go in, and reads the page again", async () => {
    tracks.addTrackToPrivatePool.mockResolvedValue({ ok: false, code: "full" });
    expect(await addTrackAction(POOL, idle, form({ track: TRACK, rights: RIGHTS }))).toMatchObject({
      problem: "full",
      fieldErrors: {},
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("is not for somebody without an artist side, or for an address that is none", async () => {
    const sent = () => form({ track: TRACK, rights: RIGHTS });
    expect(await addTrackAction("none", idle, sent())).toMatchObject({ problem: "not_allowed" });
    requirePrivatePools.mockResolvedValue({ ...nova, membership: null });
    expect(await addTrackAction(POOL, idle, sent())).toMatchObject({ problem: "not_allowed" });
    expect(tracks.addTrackToPrivatePool).not.toHaveBeenCalled();
  });
});

describe("taking a track out and liking one", () => {
  const ways = [
    ["taking out", () => takeTrackOutAction(POOL, TRACK), tracks.takeTrackOut],
    ["liking", () => likeTrackAction(TRACK, true), tracks.setPrivateLike],
  ] as const;

  it.each(ways)("%s is done for the person who asks", async (_what, press, service) => {
    expect(await press()).toBe(true);
    expect(service).toHaveBeenCalledWith(expect.objectContaining({ userId: "nova" }));
    service.mockResolvedValue(false);
    expect(await press()).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it.each(ways)(
    "%s does nothing for somebody without private pools",
    async (_what, press, service) => {
      findPrivatePools.mockResolvedValue(null);
      expect(await press()).toBe(false);
      expect(service).not.toHaveBeenCalled();
    },
  );

  it("does nothing with an id that is none", async () => {
    expect(await takeTrackOutAction(POOL, "1")).toBe(false);
    expect(await takeTrackOutAction("1", TRACK)).toBe(false);
    expect(await likeTrackAction("1", true)).toBe(false);
    expect(tracks.takeTrackOut).not.toHaveBeenCalled();
    expect(tracks.setPrivateLike).not.toHaveBeenCalled();
  });
});

describe("seeing what is new", () => {
  const COUNT = { messages: 1, notifications: 0, tracks: 0, at: 1 };
  beforeEach(() => {
    countNew.mockResolvedValue(COUNT);
  });

  it("is remembered, and answers the numbers of now without reading the page again", async () => {
    expect(await seenTracksAction(POOL, TRACK)).toEqual(COUNT);
    expect(tracks.markPrivateTracksSeen).toHaveBeenCalledExactlyOnceWith({
      userId: "nova",
      poolId: POOL,
      newestId: TRACK,
    });
    expect(countNew).toHaveBeenCalledWith({ userId: "nova", workspaceId: "ws-1" });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("is nothing for somebody without private pools, or with an address that is none", async () => {
    expect(await seenTracksAction("night-crew", TRACK)).toBeNull();
    expect(await seenTracksAction(POOL, "")).toBeNull();
    findPrivatePools.mockResolvedValue(null);
    expect(await seenTracksAction(POOL, TRACK)).toBeNull();
    expect(tracks.markPrivateTracksSeen).not.toHaveBeenCalled();
  });
});

describe("why a download did not start", () => {
  it("is asked for the person who is signed in alone, and for an id that is one", async () => {
    whyNoPrivateDownload.mockResolvedValue({ state: "open" });
    expect(await privateDownloadAccessAction(TRACK)).toEqual({ state: "open" });
    expect(whyNoPrivateDownload).toHaveBeenCalledExactlyOnceWith("nova", TRACK);
    expect(await privateDownloadAccessAction("1")).toBeNull();
    findPrivatePools.mockResolvedValue(null);
    expect(await privateDownloadAccessAction(TRACK)).toBeNull();
    expect(whyNoPrivateDownload).toHaveBeenCalledOnce();
  });
});
