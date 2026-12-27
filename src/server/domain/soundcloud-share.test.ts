import { describe, expect, it } from "vitest";
import {
  isAllowedSoundCloudRedirect,
  isSoundCloudShortLink,
  pickSoundCloudLink,
  shortLinkAddress,
} from "./soundcloud-share";

describe("pickSoundCloudLink", () => {
  it("finds the link in the text the SoundCloud app shares", () => {
    expect(
      pickSoundCloudLink(
        "Listen to Night Drive by Nova Lights on #SoundCloud\nhttps://on.soundcloud.com/AbC123xyz",
      ),
    ).toBe("https://on.soundcloud.com/AbC123xyz");
    expect(pickSoundCloudLink("Check this: https://m.soundcloud.com/nova/night-drive.")).toBe(
      "https://m.soundcloud.com/nova/night-drive",
    );
  });

  it("leaves a single link or text without a SoundCloud link as it is", () => {
    expect(pickSoundCloudLink("  https://soundcloud.com/nova/night-drive ")).toBe(
      "https://soundcloud.com/nova/night-drive",
    );
    expect(pickSoundCloudLink("see https://example.com/x")).toBe("see https://example.com/x");
  });
});

describe("short links and redirects", () => {
  it("recognises the app's short links", () => {
    expect(isSoundCloudShortLink("https://on.soundcloud.com/AbC123")).toBe(true);
    expect(isSoundCloudShortLink("https://soundcloud.com/nova/night-drive")).toBe(false);
  });

  it("opens a short link only at SoundCloud's own address", () => {
    expect(shortLinkAddress("https://on.soundcloud.com/AbC123?si=1#x")).toBe(
      "https://on.soundcloud.com/AbC123",
    );
    expect(shortLinkAddress("https://ON.soundcloud.com/a_B-9/")).toBe(
      "https://on.soundcloud.com/a_B-9",
    );
    for (const refused of [
      "https://on.soundcloud.com/",
      "https://on.soundcloud.com//evil.example/x",
      "https://on.soundcloud.com/AbC123/more",
      "https://on.soundcloud.com/%2e%2e%2fx",
      "http://on.soundcloud.com/AbC123",
      "https://on.soundcloud.com:8443/AbC123",
      "https://nova:pw@on.soundcloud.com/AbC123",
      "https://on.soundcloud.com.evil.example/AbC123",
      "https://evil.example/on.soundcloud.com/AbC123",
      "https://soundcloud.com/nova/night-drive",
      "not a link",
    ]) {
      expect(shortLinkAddress(refused), refused).toBeNull();
    }
  });

  it("follows redirects only to SoundCloud over https", () => {
    expect(isAllowedSoundCloudRedirect("https://soundcloud.com/nova/night-drive?si=1")).toBe(true);
    expect(isAllowedSoundCloudRedirect("https://m.soundcloud.com/nova/night-drive")).toBe(true);
    expect(isAllowedSoundCloudRedirect("http://soundcloud.com/nova")).toBe(false);
    expect(isAllowedSoundCloudRedirect("https://soundcloud.com.evil.example/x")).toBe(false);
    expect(isAllowedSoundCloudRedirect("https://user:pw@soundcloud.com/x")).toBe(false);
    expect(isAllowedSoundCloudRedirect("https://soundcloud.com:8443/x")).toBe(false);
    expect(isAllowedSoundCloudRedirect("https://169.254.169.254/latest")).toBe(false);
  });
});
