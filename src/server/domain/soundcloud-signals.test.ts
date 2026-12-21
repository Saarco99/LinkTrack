import { describe, expect, it } from "vitest";
import {
  checkAllowedAt,
  contactsBehind,
  listsToRead,
  othersCount,
  pauseBeforeNextRequest,
  pauseAfterRateLimit,
  secretTokenOf,
  soundCloudIdOf,
  sourceOfTrack,
} from "./soundcloud-signals";

describe("contactsBehind", () => {
  const contacts = new Map([
    ["https://soundcloud.com/nova-lights", "contact-nova"],
    ["https://soundcloud.com/dj_theo", "contact-theo"],
  ]);

  it("matches people by the profile link stored on a contact, however it is written", () => {
    expect(
      contactsBehind(
        [
          { permalink_url: "https://soundcloud.com/Nova-Lights" },
          { permalink_url: "http://www.soundcloud.com/dj_theo?utm_source=api" },
        ],
        contacts,
      ),
    ).toEqual(["contact-nova", "contact-theo"]);
  });

  it("drops strangers and names each contact once", () => {
    expect(
      contactsBehind(
        [
          { permalink_url: "https://soundcloud.com/a-stranger" },
          { permalink_url: "https://soundcloud.com/nova-lights" },
          { permalink_url: "https://soundcloud.com/nova-lights" },
        ],
        contacts,
      ),
    ).toEqual(["contact-nova"]);
  });

  it("never matches a missing, foreign or lookalike link", () => {
    expect(
      contactsBehind(
        [
          { permalink_url: null },
          {},
          { permalink_url: "https://soundcloud.com.example.com/nova-lights" },
          { permalink_url: "https://soundcloud.com/nova-lights/a-track" },
        ],
        contacts,
      ),
    ).toEqual([]);
  });
});

describe("soundCloudIdOf", () => {
  it("reads the number of a track or person", () => {
    expect(soundCloudIdOf("soundcloud:tracks:308946187", "tracks")).toBe("308946187");
    expect(soundCloudIdOf("soundcloud:users:42", "users")).toBe("42");
  });
  it("refuses another kind and anything malformed", () => {
    expect(soundCloudIdOf("soundcloud:users:42", "tracks")).toBeNull();
    expect(soundCloudIdOf("soundcloud:tracks:42/../me", "tracks")).toBeNull();
    expect(soundCloudIdOf(undefined, "tracks")).toBeNull();
  });
});

describe("secretTokenOf", () => {
  it("reads the token of a private link", () => {
    expect(secretTokenOf("https://soundcloud.com/nova-lights/demo/s-aBc123")).toBe("s-aBc123");
  });
  it("finds none in a public link or on another site", () => {
    expect(secretTokenOf("https://soundcloud.com/nova-lights/demo")).toBeNull();
    expect(secretTokenOf("https://example.com/nova-lights/demo/s-aBc123")).toBeNull();
    expect(secretTokenOf("https://soundcloud.com/nova-lights/demo/s-a&b")).toBeNull();
  });
});

describe("sourceOfTrack", () => {
  const profile = "https://soundcloud.com/nova-lights";
  it("links a public track to itself", () => {
    expect(
      sourceOfTrack({ sharing: "public", permalink_url: `${profile}/night-drive` }, profile),
    ).toBe(`${profile}/night-drive`);
  });
  it("links a private track to the profile, so its secret link is never kept", () => {
    expect(
      sourceOfTrack({ sharing: "private", permalink_url: `${profile}/demo/s-aBc123` }, profile),
    ).toBe(profile);
    expect(sourceOfTrack({ permalink_url: `${profile}/demo` }, profile)).toBe(profile);
  });
  it("refuses a public link that still carries a secret or leaves SoundCloud", () => {
    expect(
      sourceOfTrack({ sharing: "public", permalink_url: `${profile}/demo/s-aBc123` }, profile),
    ).toBe(profile);
    expect(
      sourceOfTrack({ sharing: "public", permalink_url: "https://example.com/x" }, profile),
    ).toBe(profile);
  });
});

describe("listsToRead", () => {
  it("skips lists SoundCloud says are empty", () => {
    expect(listsToRead({ favoritings_count: 0, reposts_count: 3, comment_count: 0 })).toEqual([
      "reposted",
    ]);
  });
  it("reads a list whose size is unknown", () => {
    expect(listsToRead({ favoritings_count: null })).toEqual(["reposted", "commented", "liked"]);
  });
});

describe("othersCount", () => {
  it("is everyone who is not a contact, and never below zero", () => {
    expect(othersCount(12, 2)).toBe(10);
    expect(othersCount(1, 2)).toBe(0);
  });
  it("stays unknown when SoundCloud gave no total", () => {
    expect(othersCount(null, 2)).toBeNull();
  });
});

describe("pacing", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it("leaves a second between two requests", () => {
    expect(pauseBeforeNextRequest(null, now)).toBe(0);
    expect(pauseBeforeNextRequest(ago(300), now)).toBe(700);
    expect(pauseBeforeNextRequest(ago(5_000), now)).toBe(0);
  });

  it("waits out a short rate limit and gives up on a long one", () => {
    expect(pauseAfterRateLimit(new Headers({ "Retry-After": "20" }), now)).toBe(20_000);
    expect(pauseAfterRateLimit(new Headers({ "Retry-After": "3600" }), now)).toBeNull();
  });

  it("falls back to the reset time, and to giving up", () => {
    const reset = String(now.getTime() / 1000 + 30);
    expect(pauseAfterRateLimit(new Headers({ "X-Ratelimit-Reset": reset }), now)).toBe(30_000);
    expect(pauseAfterRateLimit(new Headers(), now)).toBeNull();
    expect(pauseAfterRateLimit(new Headers({ "Retry-After": "soon" }), now)).toBeNull();
  });

  it("allows a new check 15 minutes after the last one was asked for", () => {
    expect(checkAllowedAt(null, now)).toBeNull();
    expect(checkAllowedAt(ago(60_000), now)).toEqual(new Date("2026-12-20T12:14:00Z"));
    expect(checkAllowedAt(ago(15 * 60_000), now)).toBeNull();
  });
});
