import { describe, expect, it } from "vitest";
import { soundCloudSecretToken, soundCloudWidgetSrc } from "./soundcloud-widget";

describe("soundCloudSecretToken", () => {
  it("reads the token of a secret link and nothing else", () => {
    expect(soundCloudSecretToken("https://soundcloud.com/nova-lights/night-drive/s-AbC123")).toBe(
      "s-AbC123",
    );
    expect(soundCloudSecretToken("https://soundcloud.com/nova-lights/night-drive")).toBeNull();
    expect(soundCloudSecretToken("https://soundcloud.com/nova-lights/night-drive/s-")).toBeNull();
    expect(soundCloudSecretToken("not a url")).toBeNull();
  });
});

describe("soundCloudWidgetSrc", () => {
  it("builds the oEmbed iframe format with the token as its own parameter", () => {
    const src = new URL(soundCloudWidgetSrc("123456", "s-AbC123") ?? "");
    expect(src.origin).toBe("https://w.soundcloud.com");
    expect(src.pathname).toBe("/player/");
    expect(src.searchParams.get("url")).toBe("https://api.soundcloud.com/tracks/123456");
    expect(src.searchParams.get("secret_token")).toBe("s-AbC123");
    expect(src.searchParams.get("auto_play")).toBe("false");
  });

  it("leaves the token out for public tracks", () => {
    const src = new URL(soundCloudWidgetSrc("123456", null) ?? "");
    expect(src.searchParams.has("secret_token")).toBe(false);
  });

  it("refuses ids and tokens that could inject parameters", () => {
    expect(soundCloudWidgetSrc("123&auto_play=true", null)).toBeNull();
    const src = new URL(soundCloudWidgetSrc("1", "s-a&x=1") ?? "");
    expect(src.searchParams.has("secret_token")).toBe(false);
  });
});
