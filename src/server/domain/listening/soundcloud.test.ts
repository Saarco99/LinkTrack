import { describe, expect, it } from "vitest";
import { soundCloudDestination, soundCloudOpenSchema } from "./soundcloud";

describe("soundCloudDestination", () => {
  it("opens stored SoundCloud track links, secret or public", () => {
    expect(
      soundCloudDestination("https://soundcloud.com/lumen-drift/night-harbor/s-AbCd1234"),
    ).toBe("https://soundcloud.com/lumen-drift/night-harbor/s-AbCd1234");
    expect(soundCloudDestination("https://soundcloud.com/lumen-drift/night-harbor")).toBe(
      "https://soundcloud.com/lumen-drift/night-harbor",
    );
  });

  it("refuses anything that is not a SoundCloud track", () => {
    for (const url of [
      "https://www.dropbox.com/scl/fi/abc/night.wav?rlkey=k&raw=1",
      "https://example.com/lumen-drift/night-harbor",
      "javascript:alert(1)",
      "https://soundcloud.com/lumen-drift/sets/night",
      "",
    ]) {
      expect(soundCloudDestination(url)).toBeNull();
    }
  });
});

describe("soundCloudOpenSchema", () => {
  it("takes the session and visibility, and nothing else", () => {
    expect(soundCloudOpenSchema.safeParse({ sid: "x", visible: true }).success).toBe(true);
    expect(soundCloudOpenSchema.safeParse({ sid: "x", visible: "yes" }).success).toBe(false);
    expect(
      soundCloudOpenSchema.safeParse({ sid: "x", visible: true, events: ["play_start"] }).success,
    ).toBe(false);
  });
});
