import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireMember, deleteTrackAsset, trackOfAsset, rewriteSharedDrafts, refresh } = vi.hoisted(
  () => ({
    requireMember: vi.fn(),
    deleteTrackAsset: vi.fn(),
    trackOfAsset: vi.fn(),
    rewriteSharedDrafts: vi.fn(),
    refresh: vi.fn(),
  }),
);
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("@/server/repositories/campaign-presets", () => ({ draftCampaignsForNewTrack: vi.fn() }));
vi.mock("@/server/repositories/campaigns", () => ({ rewriteSharedDrafts }));
vi.mock("@/server/repositories/track-assets", () => ({
  deleteTrackAsset,
  makePrimaryTrackAsset: vi.fn(),
  trackOfAsset,
}));
vi.mock("@/server/repositories/track-audio", () => ({ saveWaveform: vi.fn() }));
vi.mock("@/server/repositories/tracks", () => ({
  createTrack: vi.fn(),
  setTrackArchived: vi.fn(),
  updateTrack: vi.fn(),
}));
vi.mock("@/server/services/soundcloud", () => ({
  expandSoundCloudLink: vi.fn(),
  lookupSoundCloudDetails: vi.fn(),
}));
vi.mock("@/server/services/track-assets", () => ({ addTrackAssetFromLink: vi.fn() }));
vi.mock("@/server/services/track-audio", () => ({ removeTrackAudio: vi.fn() }));

import { removeTrackAssetAction } from "./actions";

describe("removeTrackAssetAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireMember.mockResolvedValue({ membership: { workspaceId: "ws-1" } });
    trackOfAsset.mockResolvedValue("track-1");
  });

  it("writes the drafts of the link's track again, which can name its SoundCloud page", async () => {
    deleteTrackAsset.mockResolvedValue({ ok: true });
    expect(await removeTrackAssetAction(randomUUID(), { status: "idle" }, new FormData())).toEqual({
      status: "idle",
    });
    expect(rewriteSharedDrafts).toHaveBeenCalledWith("ws-1", { trackId: "track-1" });
  });

  it("leaves them while the artist is asked about the people who wait", async () => {
    deleteTrackAsset.mockResolvedValue({ ok: false, error: "people_wait", people: 2 });
    expect(await removeTrackAssetAction(randomUUID(), { status: "idle" }, new FormData())).toEqual({
      status: "confirm",
      people: 2,
    });
    expect(rewriteSharedDrafts).not.toHaveBeenCalled();
  });
});
