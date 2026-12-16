import { describe, expect, it } from "vitest";
import { oEmbedResource, profileFromOEmbed, soundCloudAvatarUrl } from "./soundcloud-profile";

const iframe = (apiPath: string) =>
  `<iframe width="100%" height="450" scrolling="no" frameborder="no" src="https://w.soundcloud.com/player/?visual=true&url=${encodeURIComponent(`https://api.soundcloud.com/${apiPath}`)}&show_artwork=true"></iframe>`;

// The shape SoundCloud returned for a public profile on 2026-12-16.
const profile = {
  html: iframe("users/193"),
  title: "Nova Lights",
  author_name: "Nova Lights",
  author_url: "https://soundcloud.com/nova-lights",
  thumbnail_url: "https://i1.sndcdn.com/avatars-69H9MhsAT5XDDltu-1X6yHw-t500x500.jpg",
};

describe("oEmbedResource", () => {
  it("tells profiles, tracks and playlists apart", () => {
    expect(oEmbedResource(iframe("users/193"))).toBe("user");
    expect(oEmbedResource(iframe("tracks/42"))).toBe("track");
    expect(oEmbedResource(iframe("playlists/7"))).toBe("playlist");
  });

  it("reads the &amp; spelling", () => {
    const html = iframe("users/193").replaceAll("&", "&amp;");
    expect(oEmbedResource(html)).toBe("user");
  });

  it("returns null for anything else", () => {
    expect(oEmbedResource("<p>no iframe</p>")).toBeNull();
    expect(oEmbedResource('<iframe src="not a url"></iframe>')).toBeNull();
    expect(
      oEmbedResource(`<iframe src="https://w.soundcloud.com/player/?x=1"></iframe>`),
    ).toBeNull();
    expect(
      oEmbedResource(
        `<iframe src="https://w.soundcloud.com/player/?url=${encodeURIComponent("https://evil.example/users/1")}"></iframe>`,
      ),
    ).toBeNull();
  });
});

describe("soundCloudAvatarUrl", () => {
  it("keeps sndcdn.com avatars in the 100×100 size", () => {
    expect(soundCloudAvatarUrl(profile.thumbnail_url)).toBe(
      "https://i1.sndcdn.com/avatars-69H9MhsAT5XDDltu-1X6yHw-large.jpg",
    );
    expect(soundCloudAvatarUrl("https://i1.sndcdn.com/avatars-abc_DEF-xyz-large.png")).toBe(
      "https://i1.sndcdn.com/avatars-abc_DEF-xyz-large.png",
    );
  });

  it("drops query strings and fragments", () => {
    expect(soundCloudAvatarUrl(`${profile.thumbnail_url}?x=1#y`)).toBe(
      "https://i1.sndcdn.com/avatars-69H9MhsAT5XDDltu-1X6yHw-large.jpg",
    );
  });

  it("refuses the default picture, other hosts and other schemes", () => {
    for (const url of [
      "https://a1.sndcdn.com/images/default_avatar_large.png",
      "http://i1.sndcdn.com/avatars-abc-large.jpg",
      "https://sndcdn.com.evil.example/avatars-abc-large.jpg",
      "https://evil.example/avatars-abc-large.jpg",
      "https://user:pw@i1.sndcdn.com/avatars-abc-large.jpg",
      "https://i1.sndcdn.com:8443/avatars-abc-large.jpg",
      "https://i1.sndcdn.com/avatars-abc-large.gif",
      "https://i1.sndcdn.com/artworks-abc-large.jpg",
      "javascript:alert(1)",
      "",
      null,
      undefined,
      `https://i1.sndcdn.com/avatars-${"a".repeat(400)}-large.jpg`,
    ]) {
      expect(soundCloudAvatarUrl(url)).toBeNull();
    }
  });
});

describe("profileFromOEmbed", () => {
  it("returns the name, picture and canonical profile URL", () => {
    expect(profileFromOEmbed(profile, "https://soundcloud.com/nova-lights")).toEqual({
      name: "Nova Lights",
      avatarUrl: "https://i1.sndcdn.com/avatars-69H9MhsAT5XDDltu-1X6yHw-large.jpg",
      profileUrl: "https://soundcloud.com/nova-lights",
    });
  });

  it("follows the canonical URL SoundCloud names", () => {
    const result = profileFromOEmbed(
      { ...profile, author_url: "https://soundcloud.com/Nova-Lights-Official" },
      "https://soundcloud.com/nova-lights",
    );
    expect(result?.profileUrl).toBe("https://soundcloud.com/nova-lights-official");
  });

  it("keeps the requested URL when SoundCloud names none", () => {
    const result = profileFromOEmbed(
      { ...profile, author_url: null },
      "https://soundcloud.com/nova-lights",
    );
    expect(result?.profileUrl).toBe("https://soundcloud.com/nova-lights");
  });

  it("has no picture for the default avatar", () => {
    const result = profileFromOEmbed(
      { ...profile, thumbnail_url: "https://a1.sndcdn.com/images/default_avatar_large.png" },
      "https://soundcloud.com/nova-lights",
    );
    expect(result?.avatarUrl).toBeNull();
  });

  it("cleans the name and clips it", () => {
    const result = profileFromOEmbed(
      { ...profile, author_name: `  Nova\n\tLights ${"x".repeat(300)}` },
      "https://soundcloud.com/nova-lights",
    );
    expect(result?.name.startsWith("Nova Lights x")).toBe(true);
    expect(result?.name.length).toBeLessThanOrEqual(200);
  });

  it("refuses tracks, playlists and nameless answers", () => {
    expect(profileFromOEmbed({ ...profile, html: iframe("tracks/1") }, "x")).toBeNull();
    expect(profileFromOEmbed({ ...profile, html: iframe("playlists/1") }, "x")).toBeNull();
    expect(profileFromOEmbed({ ...profile, author_name: "  " }, "x")).toBeNull();
  });
});
