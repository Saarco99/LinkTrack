import { describe, expect, it } from "vitest";
import {
  countStorePresses,
  isOutBy,
  localDateIn,
  localMinute,
  MAX_RELEASE_LINKS,
  releaseDayInputSchema,
  releaseIsDue,
  storeNameOf,
  mayStillSayUnreleased,
  thanksMayGo,
} from "./release-day";

describe("storeNameOf", () => {
  it.each([
    ["https://open.spotify.com/track/abc", "Spotify"],
    ["https://spotify.com/album/abc", "Spotify"],
    ["https://music.apple.com/us/album/night-drive/1", "Apple Music"],
    ["https://www.beatport.com/track/night-drive/1", "Beatport"],
    ["https://novalights.bandcamp.com/track/night-drive", "Bandcamp"],
    ["https://soundcloud.com/nova-lights/night-drive", "SoundCloud"],
    ["https://www.youtube.com/watch?v=abc", "YouTube"],
    ["https://youtu.be/abc", "YouTube"],
    ["https://music.youtube.com/watch?v=abc", "YouTube"],
    ["https://tidal.com/browse/track/1", "Tidal"],
    ["https://listen.tidal.com/track/1", "Tidal"],
    ["https://www.deezer.com/track/1", "Deezer"],
    ["https://www.traxsource.com/track/1/night-drive", "Traxsource"],
    ["https://www.junodownload.com/products/night-drive/1", "Juno Download"],
  ])("names %s as %s", (url, name) => {
    expect(storeNameOf(url)).toBe(name);
  });

  it("gives no name to any other address", () => {
    expect(storeNameOf("https://example.com/night-drive")).toBeNull();
    // A store's name inside another host is not that store.
    expect(storeNameOf("https://spotify.com.example.com/x")).toBeNull();
    expect(storeNameOf("https://notspotify.com/x")).toBeNull();
    expect(storeNameOf("not a url")).toBeNull();
  });
});

function form(values: Record<string, string>) {
  return releaseDayInputSchema.safeParse(values);
}

describe("releaseDayInputSchema", () => {
  it("keeps the filled rows in their order, with blank labels as null", () => {
    const parsed = form({
      releaseDate: "2026-12-24",
      url1: "https://www.beatport.com/track/night-drive/1",
      label1: "",
      url3: " https://example.com/smart ",
      label3: " Everywhere ",
    });
    expect(parsed.success && parsed.data).toEqual({
      releaseDate: "2026-12-24",
      links: [
        { url: "https://www.beatport.com/track/night-drive/1", label: null },
        { url: "https://example.com/smart", label: "Everywhere" },
      ],
    });
  });

  it("needs at least one link", () => {
    const parsed = form({ releaseDate: "2026-12-24" });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toContain("noLinks");
  });

  it("takes https only", () => {
    const parsed = form({ releaseDate: "2026-12-24", url1: "http://example.com/x" });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]).toMatchObject({ path: ["url1"], message: "invalidUrl" });
  });

  it("refuses the same link on two buttons, so each button keeps its own count", () => {
    const parsed = form({
      releaseDate: "2026-12-24",
      url1: "https://example.com/x",
      url2: "https://example.com/y",
      url3: "https://example.com/x",
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues).toEqual([
      expect.objectContaining({ path: ["url3"], message: "duplicateLink" }),
    ]);
  });

  it("refuses a label that is too long or not plain text", () => {
    const long = form({
      releaseDate: "2026-12-24",
      url1: "https://example.com/x",
      label1: "x".repeat(41),
    });
    expect(long.error?.issues[0]).toMatchObject({ path: ["label1"], message: "tooLong" });
    const html = form({
      releaseDate: "2026-12-24",
      url1: "https://example.com/x",
      label1: "<b>Buy</b>",
    });
    expect(html.error?.issues[0]).toMatchObject({ path: ["label1"], message: "invalidLabel" });
  });

  it("refuses a label without an address", () => {
    const parsed = form({ releaseDate: "2026-12-24", label2: "Spotify", url1: "https://x.com" });
    expect(parsed.error?.issues[0]).toMatchObject({ path: ["url2"], message: "required" });
  });

  it("refuses a missing or impossible date", () => {
    expect(form({ url1: "https://example.com" }).error?.issues[0]).toMatchObject({
      path: ["releaseDate"],
      message: "required",
    });
    expect(
      form({ releaseDate: "2026-02-30", url1: "https://example.com" }).error?.issues[0],
    ).toMatchObject({ path: ["releaseDate"], message: "invalidDate" });
  });

  it("has room for four links", () => {
    expect(MAX_RELEASE_LINKS).toBe(4);
    const values: Record<string, string> = { releaseDate: "2026-12-24" };
    for (let row = 1; row <= 5; row++) values[`url${row}`] = `https://example.com/${row}`;
    // A fifth field is not part of the form, so it is simply not read.
    const parsed = form(values);
    expect(parsed.success && parsed.data.links).toHaveLength(4);
  });
});

describe("localDateIn", () => {
  const lateEvening = new Date("2026-12-22T23:30:00Z");

  it("is the calendar date in the zone", () => {
    expect(localDateIn(lateEvening, "Europe/Berlin")).toBe("2026-12-23");
    expect(localDateIn(lateEvening, "America/New_York")).toBe("2026-12-22");
  });

  it("falls back to UTC for a zone the runtime does not know", () => {
    expect(localDateIn(lateEvening, "Not/AZone")).toBe("2026-12-22");
  });
});

describe("localMinute", () => {
  it("is the date and the time on the zone's clock", () => {
    expect(localMinute(new Date("2026-03-10T05:30:59Z"), "America/Los_Angeles")).toBe(
      "2026-03-09 22:30",
    );
    expect(localMinute(new Date("2026-12-22T23:05:00Z"), "Europe/Berlin")).toBe("2026-12-23 00:05");
  });

  it("falls back to UTC for a zone the runtime does not know", () => {
    expect(localMinute(new Date("2026-12-22T23:05:00Z"), "Not/AZone")).toBe("2026-12-22 23:05");
  });
});

describe("isOutBy", () => {
  it("is true from the start of the date in the zone", () => {
    expect(isOutBy("2026-12-23", "Europe/Berlin", new Date("2026-12-22T22:59:59Z"))).toBe(false);
    expect(isOutBy("2026-12-23", "Europe/Berlin", new Date("2026-12-22T23:00:00Z"))).toBe(true);
    expect(isOutBy("2026-12-01", "Europe/Berlin", new Date("2026-12-22T12:00:00Z"))).toBe(true);
  });
});

describe("releaseIsDue", () => {
  const midnightBerlin = new Date("2026-12-22T23:00:00Z");
  const scheduled = {
    status: "scheduled" as const,
    releaseDaySetAt: new Date("2026-12-20T10:00:00Z"),
    releasedAt: null,
    releaseDate: "2026-12-23",
  };

  it("is due at the start of the release date in the artist's zone", () => {
    expect(releaseIsDue(scheduled, "Europe/Berlin", midnightBerlin)).toBe(true);
    expect(
      releaseIsDue(scheduled, "Europe/Berlin", new Date(midnightBerlin.getTime() - 1000)),
    ).toBe(false);
  });

  it("is never due without release day, for another status, or once out", () => {
    expect(
      releaseIsDue({ ...scheduled, releaseDaySetAt: null }, "Europe/Berlin", midnightBerlin),
    ).toBe(false);
    expect(
      releaseIsDue({ ...scheduled, status: "unreleased" }, "Europe/Berlin", midnightBerlin),
    ).toBe(false);
    expect(
      releaseIsDue({ ...scheduled, releasedAt: midnightBerlin }, "Europe/Berlin", midnightBerlin),
    ).toBe(false);
    expect(releaseIsDue({ ...scheduled, releaseDate: null }, "Europe/Berlin", midnightBerlin)).toBe(
      false,
    );
  });
});

describe("thanksMayGo", () => {
  const out = new Date("2026-12-22T12:00:00Z");

  it("lets a thank-you go only while its track is out", () => {
    expect(thanksMayGo({ releaseThanks: true, trackReleasedAt: out })).toBe(true);
    expect(thanksMayGo({ releaseThanks: true, trackReleasedAt: null })).toBe(false);
  });

  it("never holds back any other campaign", () => {
    expect(thanksMayGo({ releaseThanks: false, trackReleasedAt: null })).toBe(true);
    expect(thanksMayGo({ releaseThanks: false, trackReleasedAt: out })).toBe(true);
  });
});

describe("mayStillSayUnreleased", () => {
  const OUT = new Date("2026-12-22T09:00:00Z");
  const message = (changes: Partial<Parameters<typeof mayStillSayUnreleased>[0]> = {}) => ({
    releaseThanks: false,
    releaseId: null,
    trackReleasedAt: OUT,
    body: "Hi Mara, here is Night Drive: {{listen_link}}",
    approvedAt: null,
    ...changes,
  });

  it.each([
    "Night Drive isn't released yet, and I'd like you to hear it.",
    "Night Drive isn’t released yet.",
    "It is not out yet, so please keep it to yourself.",
    "An unreleased one for you.",
    "It hasn't been released.",
  ])("finds it in the words: %s", (body) => {
    expect(mayStillSayUnreleased(message({ body }))).toBe(true);
    expect(mayStillSayUnreleased(message({ body, trackReleasedAt: null }))).toBe(false);
  });

  it("leaves a draft that says nothing about it alone", () => {
    expect(mayStillSayUnreleased(message())).toBe(false);
    expect(mayStillSayUnreleased(message({ body: null }))).toBe(false);
  });

  it("warns about a message approved before the track came out, whatever its language", () => {
    const body = "Hallo Mara, das kommt erst im Januar.";
    expect(
      mayStillSayUnreleased(message({ body, approvedAt: new Date("2026-12-21T09:00:00Z") })),
    ).toBe(true);
    expect(
      mayStillSayUnreleased(message({ body, approvedAt: new Date("2026-12-23T09:00:00Z") })),
    ).toBe(false);
  });

  it("does not doubt the thank-you, or a release that is still private", () => {
    const body = "This was unreleased when you heard it.";
    expect(mayStillSayUnreleased(message({ body, releaseThanks: true }))).toBe(false);
    expect(mayStillSayUnreleased(message({ body, releaseId: "some-release" }))).toBe(false);
  });
});

describe("countStorePresses", () => {
  const SPOTIFY_SINGLE = "https://open.spotify.com/track/single";
  const SPOTIFY_ALBUM = "https://open.spotify.com/album/album";
  const SHOP = "https://example.com/night-drive";
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 22, 12, minute));

  it("keeps a renamed button's presses in one count, by its link", () => {
    const presses = countStorePresses(
      [{ url: SPOTIFY_SINGLE, label: "Listen on Spotify" }],
      [
        { url: SPOTIFY_SINGLE, store: "Spotify", count: 40, lastAt: at(1) },
        { url: SPOTIFY_SINGLE, store: "Listen on Spotify", count: 2, lastAt: at(2) },
      ],
      "Listen",
    );
    expect(presses).toEqual({ links: [42], earlier: [] });
  });

  it("counts two buttons with the same name apart", () => {
    const presses = countStorePresses(
      [
        { url: SPOTIFY_SINGLE, label: null },
        { url: SPOTIFY_ALBUM, label: null },
      ],
      [
        { url: SPOTIFY_SINGLE, store: "Spotify", count: 3, lastAt: at(1) },
        { url: SPOTIFY_ALBUM, store: "Spotify", count: 5, lastAt: at(2) },
      ],
      "Listen",
    );
    expect(presses).toEqual({ links: [3, 5], earlier: [] });
  });

  it("counts presses recorded before links were kept by the button's name", () => {
    const presses = countStorePresses(
      [
        { url: SPOTIFY_SINGLE, label: null },
        { url: SPOTIFY_ALBUM, label: null },
        { url: SHOP, label: null },
      ],
      [
        { url: null, store: "Spotify", count: 4, lastAt: at(1) },
        { url: SPOTIFY_ALBUM, store: "Spotify", count: 1, lastAt: at(2) },
        { url: null, store: "Listen", count: 2, lastAt: at(3) },
      ],
      "Listen",
    );
    // Old presses can't tell same-named buttons apart: they stay with the first.
    expect(presses).toEqual({ links: [4, 1, 2], earlier: [] });
  });

  it("shows presses on buttons no longer on the page under the name they had", () => {
    const presses = countStorePresses(
      [{ url: SPOTIFY_SINGLE, label: null }],
      [
        { url: SHOP, store: "My shop", count: 2, lastAt: at(1) },
        { url: SHOP, store: "Shop", count: 1, lastAt: at(5) },
        { url: null, store: "Bandcamp", count: 7, lastAt: at(2) },
        { url: SPOTIFY_SINGLE, store: "Spotify", count: 1, lastAt: at(3) },
      ],
      "Listen",
    );
    expect(presses).toEqual({
      links: [1],
      earlier: [
        { store: "Bandcamp", count: 7 },
        { store: "Shop", count: 3 },
      ],
    });
  });

  it("counts nothing for a page nobody pressed yet", () => {
    expect(countStorePresses([{ url: SHOP, label: "Shop" }], [], "Listen")).toEqual({
      links: [0],
      earlier: [],
    });
  });
});
