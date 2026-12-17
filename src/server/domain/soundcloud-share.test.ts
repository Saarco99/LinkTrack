import { describe, expect, it } from "vitest";
import {
  isAllowedSoundCloudRedirect,
  isSoundCloudShortLink,
  pickSoundCloudLink,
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

  it("follows redirects only to SoundCloud over https", () => {
    expect(isAllowedSoundCloudRedirect("https://soundcloud.com/nova/night-drive?si=1")).toBe(true);
    expect(isAllowedSoundCloudRedirect("https://m.soundcloud.com/nova/night-drive")).toBe(true);
    expect(isAllowedSoundCloudRedirect("http://soundcloud.com/nova")).toBe(false);
    expect(isAllowedSoundCloudRedirect("https://soundcloud.com.evil.example/x")).toBe(false);
    expect(isAllowedSoundCloudRedirect("https://user:pw@soundcloud.com/x")).toBe(false);
    expect(isAllowedSoundCloudRedirect("https://169.254.169.254/latest")).toBe(false);
  });
});
