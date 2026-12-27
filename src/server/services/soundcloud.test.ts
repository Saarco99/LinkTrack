import { describe, expect, it, vi } from "vitest";
import {
  expandSoundCloudLink,
  lookupSoundCloudDetails,
  lookupSoundCloudProfile,
  resolveSoundCloudTrackId,
  trackIdFromOEmbedHtml,
} from "./soundcloud";

const SECRET_LINK = "https://soundcloud.com/nova-lights/night-drive/s-AbC123xYz";

const iframe = (url: string) =>
  `<iframe width="100%" height="400" scrolling="no" frameborder="no" src="https://w.soundcloud.com/player/?visual=true&amp;url=${encodeURIComponent(url)}&amp;show_artwork=true&amp;secret_token=s-AbC123xYz"></iframe>`;

function respond(status: number, body: unknown) {
  return vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

describe("trackIdFromOEmbedHtml", () => {
  it("reads the track id from either spelling of the API url", () => {
    expect(trackIdFromOEmbedHtml(iframe("https://api.soundcloud.com/tracks/123456789"))).toBe(
      "123456789",
    );
    expect(trackIdFromOEmbedHtml(iframe("soundcloud:tracks:987654321"))).toBe("987654321");
  });

  it("returns undefined for anything unexpected", () => {
    expect(trackIdFromOEmbedHtml("<p>no iframe</p>")).toBeUndefined();
    expect(
      trackIdFromOEmbedHtml(iframe("https://api.soundcloud.com/playlists/42")),
    ).toBeUndefined();
    expect(trackIdFromOEmbedHtml('<iframe src="not a url"></iframe>')).toBeUndefined();
  });
});

describe("resolveSoundCloudTrackId", () => {
  it("asks SoundCloud's oEmbed endpoint for the link and returns the track id", async () => {
    const fetchImpl = respond(200, { html: iframe("https://api.soundcloud.com/tracks/123456789") });
    expect(await resolveSoundCloudTrackId(SECRET_LINK, fetchImpl)).toEqual({
      ok: true,
      trackId: "123456789",
    });
    const requested = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(requested.origin + requested.pathname).toBe("https://soundcloud.com/oembed");
    expect(requested.searchParams.get("url")).toBe(SECRET_LINK);
    expect(requested.searchParams.get("format")).toBe("json");
  });

  it("reports a missing track", async () => {
    expect(await resolveSoundCloudTrackId(SECRET_LINK, respond(404, {}))).toEqual({
      ok: false,
      error: "soundcloud_not_found",
    });
  });

  it("reports SoundCloud as unreachable on errors, odd answers and network failures", async () => {
    for (const fetchImpl of [
      respond(500, {}),
      respond(200, { unexpected: true }),
      respond(200, { html: "<p>nothing</p>" }),
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed")),
    ]) {
      expect(await resolveSoundCloudTrackId(SECRET_LINK, fetchImpl)).toEqual({
        ok: false,
        error: "soundcloud_unreachable",
      });
    }
  });
});

describe("lookupSoundCloudDetails", () => {
  it("fills in a track from the oEmbed answer", async () => {
    const fetchImpl = respond(200, {
      html: iframe("https://api.soundcloud.com/tracks/123456789"),
      title: "Nova Lights - Night Drive (Extended Mix) by Example Records",
      author_name: "Example Records",
      thumbnail_url: "https://i1.sndcdn.com/artworks-abc-large.jpg",
      description: null,
    });
    expect(await lookupSoundCloudDetails(SECRET_LINK, fetchImpl)).toEqual({
      ok: true,
      details: {
        title: "Night Drive",
        version: "Extended Mix",
        artistDisplay: "Nova Lights",
        artworkUrl: "https://i1.sndcdn.com/artworks-abc-t500x500.jpg",
        notes: "",
      },
    });
  });

  it("refuses a playlist and passes errors on", async () => {
    const playlist = respond(200, { html: iframe("https://api.soundcloud.com/playlists/42") });
    expect(await lookupSoundCloudDetails(SECRET_LINK, playlist)).toEqual({
      ok: false,
      error: "soundcloud_not_found",
    });
    expect(await lookupSoundCloudDetails(SECRET_LINK, respond(500, {}))).toEqual({
      ok: false,
      error: "soundcloud_unreachable",
    });
  });
});

describe("lookupSoundCloudProfile", () => {
  const profileAnswer = {
    html: iframe("https://api.soundcloud.com/users/193"),
    author_name: "Nova Lights",
    author_url: "https://soundcloud.com/nova-lights",
    thumbnail_url: "https://i1.sndcdn.com/avatars-abc123-t500x500.jpg",
  };

  it("returns the name and picture of a profile", async () => {
    const fetchImpl = respond(200, profileAnswer);
    expect(await lookupSoundCloudProfile("soundcloud.com/Nova-Lights/tracks", fetchImpl)).toEqual({
      ok: true,
      profile: {
        name: "Nova Lights",
        avatarUrl: "https://i1.sndcdn.com/avatars-abc123-large.jpg",
        profileUrl: "https://soundcloud.com/nova-lights",
      },
    });
    const requested = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(requested.searchParams.get("url")).toBe("https://soundcloud.com/nova-lights");
  });

  it("refuses a link that is not a profile without asking SoundCloud", async () => {
    const fetchImpl = respond(200, profileAnswer);
    expect(await lookupSoundCloudProfile(SECRET_LINK, fetchImpl)).toEqual({
      ok: false,
      error: "not_a_profile",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reports a missing profile and an unreachable SoundCloud", async () => {
    expect(await lookupSoundCloudProfile("nova-lights", respond(404, {}))).toEqual({
      ok: false,
      error: "soundcloud_not_found",
    });
    expect(await lookupSoundCloudProfile("nova-lights", respond(500, {}))).toEqual({
      ok: false,
      error: "soundcloud_unreachable",
    });
  });

  it("does not take a track's uploader for the profile", async () => {
    const fetchImpl = respond(200, {
      ...profileAnswer,
      html: iframe("https://api.soundcloud.com/tracks/1"),
    });
    expect(await lookupSoundCloudProfile("nova-lights", fetchImpl)).toEqual({
      ok: false,
      error: "soundcloud_not_found",
    });
  });
});

describe("expandSoundCloudLink", () => {
  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

  it("opens a short link shared from the SoundCloud app, without following it blindly", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(redirect(`${SECRET_LINK}?si=abc&utm_source=clipboard`));
    expect(
      await expandSoundCloudLink(
        "Listen to Night Drive by Nova Lights on #SoundCloud https://on.soundcloud.com/AbC123",
        fetchImpl,
      ),
    ).toBe(`${SECRET_LINK}?si=abc&utm_source=clipboard`);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://on.soundcloud.com/AbC123",
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("follows one short link to another, but not without end", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(redirect("/DeF456"))
      .mockResolvedValueOnce(redirect(SECRET_LINK));
    expect(await expandSoundCloudLink("https://on.soundcloud.com/AbC123", fetchImpl)).toBe(
      SECRET_LINK,
    );
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "https://on.soundcloud.com/AbC123",
      "https://on.soundcloud.com/DeF456",
    ]);

    const loop = vi.fn<typeof fetch>().mockImplementation(async () => redirect("/AbC123"));
    expect(await expandSoundCloudLink("https://on.soundcloud.com/AbC123", loop)).toBe(
      "https://on.soundcloud.com/AbC123",
    );
    expect(loop).toHaveBeenCalledTimes(3);
  });

  it("refuses a redirect that leaves SoundCloud, and keeps the input", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(redirect("https://evil.example/steal"));
    expect(await expandSoundCloudLink("https://on.soundcloud.com/AbC123", fetchImpl)).toBe(
      "https://on.soundcloud.com/AbC123",
    );
  });

  it("keeps the input when SoundCloud does not redirect or cannot be reached", async () => {
    const broken = vi.fn<typeof fetch>().mockResolvedValue(redirect("https://["));
    expect(await expandSoundCloudLink("https://on.soundcloud.com/zz", broken)).toBe(
      "https://on.soundcloud.com/zz",
    );
    const notFound = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 }));
    expect(await expandSoundCloudLink("https://on.soundcloud.com/zz", notFound)).toBe(
      "https://on.soundcloud.com/zz",
    );
    const down = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
    expect(await expandSoundCloudLink("https://on.soundcloud.com/zz", down)).toBe(
      "https://on.soundcloud.com/zz",
    );
  });

  it("never fetches a full link", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await expandSoundCloudLink(" https://soundcloud.com/nova/night-drive ", fetchImpl)).toBe(
      "https://soundcloud.com/nova/night-drive",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
