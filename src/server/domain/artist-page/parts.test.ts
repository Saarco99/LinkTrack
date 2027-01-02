import { describe, expect, it } from "vitest";
import {
  comingShows,
  isShownOn,
  showsSchema,
  shownParts,
  trackIsOut,
  type PagePart,
  type PartTrack,
} from "./parts";

const NOW = new Date("2027-01-16T15:00:00Z");
const TODAY = "2027-01-16";

const part = (values: Partial<PagePart>): PagePart => ({
  id: "1",
  kind: "link",
  isOn: true,
  standsOut: false,
  showFrom: null,
  hideAfter: null,
  title: "Shirts",
  note: null,
  url: "https://shop.example.com",
  email: null,
  shows: [],
  picture: null,
  track: null,
  heard: [],
  ...values,
});
const track = (values: Partial<PartTrack> = {}): PartTrack => ({
  title: "Night Drive",
  isOut: true,
  stores: [{ name: "Beatport", url: "https://www.beatport.com/track/night-drive/1" }],
  ...values,
});
const show = (date: string, values: object = {}) => ({
  date,
  place: "Halle Nord",
  city: "Berlin",
  url: "https://tickets.example.com",
  ...values,
});

describe("when a part shows", () => {
  it.each([
    [{}, true],
    [{ isOn: false }, false],
    [{ showFrom: "2027-01-16" }, true],
    [{ showFrom: "2027-01-17" }, false],
    [{ hideAfter: "2027-01-16" }, true],
    [{ hideAfter: "2027-01-15" }, false],
    [{ showFrom: "2027-01-10", hideAfter: "2027-01-20" }, true],
    [{ isOn: false, showFrom: "2027-01-10" }, false],
  ])("%j: %s", (values, shown) => {
    expect(isShownOn(part(values), TODAY)).toBe(shown);
  });
});

describe("the dates of shows", () => {
  it("come in order, whatever order they were typed in", () => {
    const shows = [show("2027-02-05"), show("2027-01-23")];
    expect(comingShows(shows, NOW).map((one) => one.date)).toEqual(["2027-01-23", "2027-02-05"]);
  });

  // A show has a date and a place, no time zone. In Los Angeles the night of
  // the 16th is still going on when it is the 17th in Berlin.
  it("stay until the day is over everywhere on Earth, and then go by themselves", () => {
    const night = [show("2027-01-16")];
    expect(comingShows(night, new Date("2027-01-16T23:59:00Z"))).toHaveLength(1);
    expect(comingShows(night, new Date("2027-01-17T11:59:00Z"))).toHaveLength(1);
    expect(comingShows(night, new Date("2027-01-17T12:00:00Z"))).toEqual([]);
  });

  it("are read once more on the way out, and a damaged one is left out", () => {
    const stored = [
      show("2027-02-05"),
      show("someday"),
      show("2027-02-06", { url: "http://tickets.example.com" }),
      "nonsense",
    ];
    expect(showsSchema.parse(stored)).toEqual([show("2027-02-05")]);
    expect(showsSchema.parse({ not: "a list" })).toEqual([]);
  });
});

describe("whether a track is out", () => {
  const out = { status: "released", releaseDate: null, archivedAt: null, isSample: false } as const;
  const isOut = (values: object) => trackIsOut({ ...out, ...values }, "Europe/Berlin", NOW);

  it("is what its status says", () => {
    expect(isOut({})).toBe(true);
    expect(isOut({ status: "unreleased" })).toBe(false);
    expect(isOut({ status: "scheduled", releaseDate: "2027-01-01" })).toBe(false);
  });
  it("is never before its release date, on the artist's clock", () => {
    expect(isOut({ releaseDate: "2027-01-16" })).toBe(true);
    expect(isOut({ releaseDate: "2027-01-17" })).toBe(false);
    const late = new Date("2027-01-16T23:30:00Z");
    expect(trackIsOut({ ...out, releaseDate: "2027-01-17" }, "Europe/Berlin", late)).toBe(true);
    expect(trackIsOut({ ...out, releaseDate: "2027-01-17" }, "America/New_York", late)).toBe(false);
  });
  it("is never true for a track in the archive, or for the sample track", () => {
    expect(isOut({ archivedAt: NOW })).toBe(false);
    expect(isOut({ isSample: true })).toBe(false);
  });
});

describe("shownParts", () => {
  const shownOf = (...parts: PagePart[]) => shownParts(parts, { today: TODAY, now: NOW });

  it("keeps the order and leaves out what is off, early or over", () => {
    const shown = shownOf(
      part({ id: "a" }),
      part({ id: "b", isOn: false }),
      part({ id: "c", showFrom: "2027-02-01" }),
      part({ id: "d", kind: "text", title: null, note: "Hello" }),
    );
    expect(shown.map((one) => one.id)).toEqual(["a", "d"]);
  });

  it("names a release after its track, with the shops of the track", () => {
    const release = part({
      kind: "release",
      title: null,
      url: null,
      note: "Out now",
      track: track(),
    });
    expect(shownOf(release)).toEqual([
      {
        id: "1",
        kind: "release",
        title: "Night Drive",
        note: "Out now",
        picture: null,
        stores: [{ name: "Beatport", url: "https://www.beatport.com/track/night-drive/1" }],
      },
    ]);
  });

  it("never shows a track that is not out, nor anything of it", () => {
    const secret = track({ isOut: false, title: "Secret Title" });
    const shown = shownOf(part({ kind: "release", picture: "/secret", track: secret }));
    expect(shown).toEqual([]);
    expect(shownOf(part({ kind: "release", track: null }))).toEqual([]);
  });

  it("shows coming dates only, and no box for shows that are over", () => {
    const shows = part({
      kind: "shows",
      title: "Shows",
      shows: [show("2027-01-01"), show("2027-02-05")],
    });
    expect(shownOf(shows)).toEqual([
      { id: "1", kind: "shows", title: "Shows", shows: [show("2027-02-05")] },
    ]);
    expect(shownOf({ ...shows, shows: [show("2027-01-01")] })).toEqual([]);
  });

  it("says that there is an address for bookings, and never which one", () => {
    const booking = part({ kind: "booking", title: "Book me", email: "booking@example.com" });
    const shown = shownOf(booking);
    expect(shown).toEqual([{ id: "1", kind: "booking", title: "Book me" }]);
    expect(JSON.stringify(shown)).not.toContain("booking@example.com");
  });

  it("links with https only, whatever is stored", () => {
    expect(shownOf(part({ url: "http://shop.example.com" }))).toEqual([]);
    expect(shownOf(part({ url: "javascript:alert(1)" }))).toEqual([]);
    expect(shownOf(part({ url: null }))).toEqual([]);
  });

  it("never leads to something private, whatever is stored", () => {
    const secret = "https://soundcloud.com/nova/night-drive/s-SeCrEt42";
    expect(shownOf(part({ url: secret }))).toEqual([]);
    const stores = [
      { name: "SoundCloud", url: secret },
      { name: "Beatport", url: "https://www.beatport.com/track/night-drive/1" },
    ];
    expect(shownOf(part({ kind: "release", track: track({ stores }) }))).toMatchObject([
      { stores: [stores[1]] },
    ]);
    const shows = [{ ...show("2027-02-05"), url: secret }];
    expect(showsSchema.parse(shows)).toEqual(shows);
    expect(shownOf(part({ kind: "shows", title: "Shows", shows }))).toMatchObject([
      { shows: [{ date: "2027-02-05", url: null }] },
    ]);
  });

  it("has no private link in its words either, whatever is stored", () => {
    const secret = "https://soundcloud.com/nova/night-drive/s-SeCrEt42";
    expect(shownOf(part({ note: `New: ${secret}` }))).toMatchObject([{ note: "New:" }]);
    expect(shownOf(part({ title: secret }))).toEqual([]);
    expect(shownOf(part({ kind: "release", note: secret, track: track() }))).toMatchObject([
      { note: null },
    ]);
    expect(shownOf(part({ kind: "text", title: secret, note: `One\n${secret}` }))).toEqual([
      { id: "1", kind: "text", title: null, text: "One" },
    ]);
    const shows = [
      show("2027-02-05", { place: `Halle Nord ${secret}`, city: secret }),
      show("2027-02-06", { place: secret }),
    ];
    expect(shownOf(part({ kind: "shows", title: "Shows", shows }))).toMatchObject([
      { shows: [{ date: "2027-02-05", place: "Halle Nord", city: null }] },
    ]);
  });

  it("lets one link stand out", () => {
    expect(shownOf(part({ standsOut: true }))).toMatchObject([{ kind: "link", standsOut: true }]);
  });

  it("has a player only while there is something to hear", () => {
    const heard = [{ id: "t1", title: "Night Drive", sound: "/@nova/sound/t1?v=1", seconds: 45 }];
    const player = { kind: "listen", title: "Listen", url: null } as const;
    expect(shownParts([part({ ...player, heard })], { today: TODAY, now: NOW })).toEqual([
      { id: "1", kind: "listen", title: "Listen", tracks: heard },
    ]);
    expect(shownParts([part(player)], { today: TODAY, now: NOW })).toEqual([]);
  });
});
