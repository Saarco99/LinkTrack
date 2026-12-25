import { describe, expect, it } from "vitest";
import {
  checkAssetPurpose,
  isAiffLink,
  parseAssetLink,
  type ParsedAssetLink,
} from "./track-assets";

function parsed(input: string): ParsedAssetLink {
  const result = parseAssetLink(input);
  if (!result.ok) throw new Error(`expected ${input} to parse, got ${result.error}`);
  return result.link;
}

function errorOf(input: string): string {
  const result = parseAssetLink(input);
  if (result.ok) throw new Error(`expected ${input} to be refused`);
  return result.error;
}

describe("parseAssetLink: SoundCloud", () => {
  it("accepts a secret link, drops share parameters and masks the token for display", () => {
    const link = parsed(
      "https://soundcloud.com/nova-lights/night-drive/s-AbC123xYz?si=abc&utm_source=clipboard",
    );
    expect(link).toEqual({
      kind: "soundcloud_secret",
      url: "https://soundcloud.com/nova-lights/night-drive/s-AbC123xYz",
      display: "soundcloud.com/nova-lights/night-drive/s-•••••",
    });
    expect(link.display).not.toContain("AbC123xYz");
  });

  it("accepts public links on the www and mobile hosts", () => {
    for (const input of [
      "https://www.soundcloud.com/nova-lights/night-drive",
      "https://m.soundcloud.com/nova-lights/night-drive/",
      "http://soundcloud.com/nova-lights/night-drive#t=0:30",
    ]) {
      expect(parsed(input)).toEqual({
        kind: "soundcloud_public",
        url: "https://soundcloud.com/nova-lights/night-drive",
        display: "soundcloud.com/nova-lights/night-drive",
      });
    }
  });

  it("refuses short links, profiles, playlists and SoundCloud pages", () => {
    expect(errorOf("https://on.soundcloud.com/AbCdEf")).toBe("soundcloud_short_link");
    for (const input of [
      "https://soundcloud.com/nova-lights",
      "https://soundcloud.com/nova-lights/sets/summer-promo",
      "https://soundcloud.com/discover/sets/new",
      "https://soundcloud.com/nova-lights/night-drive/not-a-token",
      "https://soundcloud.com/nova-lights/night-drive/s-abc/extra",
    ]) {
      expect(errorOf(input)).toBe("soundcloud_not_a_track");
    }
  });
});

describe("parseAssetLink: Dropbox", () => {
  it("keeps rlkey and other parameters, swaps dl for raw=1, and shows only the file name", () => {
    const link = parsed(
      "https://www.dropbox.com/scl/fi/abc123def/Night%20Drive%20(Club%20Mix).wav?rlkey=k3y&st=s7&dl=0",
    );
    expect(link.kind).toBe("dropbox");
    const url = new URL(link.url);
    expect(url.host).toBe("www.dropbox.com");
    expect(url.searchParams.get("rlkey")).toBe("k3y");
    expect(url.searchParams.get("st")).toBe("s7");
    expect(url.searchParams.get("raw")).toBe("1");
    expect(url.searchParams.has("dl")).toBe(false);
    expect(link.display).toBe("dropbox.com/…/Night Drive (Club Mix).wav");
    expect(link.display).not.toContain("k3y");
    expect(link.fileName).toBe("Night Drive (Club Mix).wav");
  });

  it("accepts legacy /s/ links without an rlkey", () => {
    const link = parsed("https://dropbox.com/s/xyz789/demo.mp3?dl=1");
    expect(link.url).toBe("https://www.dropbox.com/s/xyz789/demo.mp3?raw=1");
  });

  it("refuses folders, new links without rlkey and other Dropbox pages", () => {
    expect(errorOf("https://www.dropbox.com/scl/fo/abc/def?rlkey=k")).toBe("dropbox_folder");
    expect(errorOf("https://www.dropbox.com/scl/fi/abc/demo.wav?dl=0")).toBe(
      "dropbox_missing_rlkey",
    );
    expect(errorOf("https://www.dropbox.com/home/Music")).toBe("unsupported_link");
    expect(errorOf("https://dl.dropboxusercontent.com/s/xyz/demo.wav")).toBe("unsupported_link");
  });
});

describe("parseAssetLink: anything else", () => {
  it("refuses other hosts, non-web schemes, credentials and garbage", () => {
    expect(errorOf("https://example.com/demo.wav")).toBe("unsupported_link");
    expect(errorOf("https://soundcloud.com.example.com/a/b")).toBe("unsupported_link");
    expect(errorOf("ftp://soundcloud.com/a/b")).toBe("invalid_url");
    expect(errorOf("https://user:pass@soundcloud.com/a/b")).toBe("invalid_url");
    expect(errorOf("not a link")).toBe("invalid_url");
    expect(errorOf("")).toBe("invalid_url");
  });
});

describe("checkAssetPurpose", () => {
  const dropbox = (name: string) => parsed(`https://www.dropbox.com/scl/fi/abc/${name}?rlkey=k`);

  it("lets SoundCloud links stream but not download", () => {
    const link = parsed("https://soundcloud.com/nova-lights/night-drive");
    expect(checkAssetPurpose(link, "stream")).toEqual({ ok: true });
    expect(checkAssetPurpose(link, "download")).toEqual({
      ok: false,
      error: "soundcloud_download",
    });
  });

  it("streams only audio files from Dropbox, but allows any download", () => {
    expect(checkAssetPurpose(dropbox("demo.WAV"), "stream")).toEqual({ ok: true });
    expect(checkAssetPurpose(dropbox("stems.zip"), "stream")).toEqual({
      ok: false,
      error: "not_an_audio_file",
    });
    expect(checkAssetPurpose(dropbox("no-extension"), "stream")).toEqual({
      ok: false,
      error: "not_an_audio_file",
    });
    expect(checkAssetPurpose(dropbox("stems.zip"), "download")).toEqual({ ok: true });
  });
});

describe("isAiffLink", () => {
  const dropbox = (name: string) => parsed(`https://www.dropbox.com/scl/fi/abc/${name}?rlkey=k`);

  it.each(["demo.aiff", "demo.AIF", "Night%20Drive%20v1.2.aiff"])("notices %s", (name) => {
    expect(isAiffLink(dropbox(name))).toBe(true);
  });

  it.each(["demo.wav", "demo.mp3", "aiff.wav", "demo.aiff.zip"])("leaves %s alone", (name) => {
    expect(isAiffLink(dropbox(name))).toBe(false);
  });

  it("never takes a SoundCloud link for a file", () => {
    expect(isAiffLink(parsed("https://soundcloud.com/nova-lights/demo-aiff"))).toBe(false);
  });
});
