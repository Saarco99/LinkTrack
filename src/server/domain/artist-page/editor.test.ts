import { describe, expect, it } from "vitest";
import {
  draftOf,
  pageInputSchema,
  partInputSchema,
  previewPart,
  readParts,
  standingOf,
  withOpenedLinks,
  type EditorTrack,
  type PartDraft,
  type PartDraftOf,
} from "./editor";
import { shownParts } from "./parts";

const ID = "5b0f5d5e-8c8b-4b53-9d0c-0d3b0d4f8a11";
const OTHER = "0a3c2f1e-4c7d-4f0e-8a55-b1f6d0c9e222";
const every = { id: ID, isOn: true, showFrom: "", hideAfter: "" };
const link: PartDraftOf<"link"> = {
  ...every,
  kind: "link",
  title: "Shop",
  note: "",
  url: "shop.example.com",
  standsOut: false,
  picture: "keep",
};
const text: PartDraft = { ...every, kind: "text", title: "", note: "Hello" };
const SHOW = { date: "2027-02-01", place: "Club Example", city: "", url: "" };
const shows: PartDraftOf<"shows"> = { ...every, kind: "shows", title: "Shows", shows: [SHOW] };
const release: PartDraft = { ...every, kind: "release", trackId: OTHER, note: "" };
const booking: PartDraft = { ...every, kind: "booking", title: "Book me", email: "a@example.com" };
const listen: PartDraft = { ...every, kind: "listen", title: "Listen" };
const track: EditorTrack = {
  trackId: OTHER,
  title: "Night Drive",
  isOut: true,
  artworkUrl: "https://covers.example.com/1.jpg",
  stores: [],
};

const HEARD = { id: "t1", title: "Slow Tide", sound: "/@nova/sound/t1?v=1", seconds: 45 };

const errorsOf = (draft: PartDraft) => {
  const read = readParts([draft]);
  return read.ok ? null : read.errors[draft.id];
};

describe("what an artist typed", () => {
  it("is stored without spaces around it, with https, and with null for nothing", () => {
    expect(
      partInputSchema.parse({ ...link, title: "  Shop\n now ", hideAfter: "2027-03-01" }),
    ).toEqual({
      ...link,
      title: "Shop now",
      note: null,
      url: "https://shop.example.com",
      showFrom: null,
      hideAfter: "2027-03-01",
    });
    expect(partInputSchema.parse(shows)).toMatchObject({
      shows: [{ date: "2027-02-01", place: "Club Example", city: null, url: null }],
    });
  });

  it("keeps the lines of a text and nothing else that cannot be seen", () => {
    expect(partInputSchema.parse({ ...text, note: " One\r\nTwo\u0000\u0007 \n" })).toMatchObject({
      title: null,
      note: "One\nTwo",
    });
  });

  it.each<[string, PartDraft, Record<string, string>]>([
    ["no title", { ...link, title: " " }, { title: "required" }],
    ["a long title", { ...link, title: "x".repeat(81) }, { title: "tooLong" }],
    ["no link", { ...link, url: "" }, { url: "required" }],
    ["http", { ...link, url: "http://example.com" }, { url: "invalidUrl" }],
    ["a script", { ...link, url: "javascript:alert(1)" }, { url: "invalidUrl" }],
    ["a name in the link", { ...link, url: "https://a:b@example.com" }, { url: "invalidUrl" }],
    [
      "a link that opens something private",
      { ...link, url: "soundcloud.com/nova/slow-tide/s-SeCrEt42" },
      { url: "privateLink" },
    ],
    ["no words", { ...text, note: "\n" }, { note: "required" }],
    [
      "a private link in its words",
      { ...text, note: "New: https://soundcloud.com/nova/slow-tide/s-SeCrEt42" },
      { note: "privateLink" },
    ],
    [
      "a short link in its words",
      { ...text, note: "New: https://on.soundcloud.com/AbC123" },
      { note: "shortLinkInWords" },
    ],
    ["no track", { ...release, trackId: "" }, { trackId: "required" }],
    ["no address", { ...booking, email: "me@" }, { email: "invalidEmail" }],
    ["half a date", { ...link, showFrom: "0027-01-01" }, { showFrom: "invalidDate" }],
    [
      "an end before the start",
      { ...link, showFrom: "2027-03-02", hideAfter: "2027-03-01" },
      { hideAfter: "endsBeforeStart" },
    ],
    [
      "a show without a day and a place",
      { ...shows, shows: [{ date: "", place: "", city: "", url: "tickets" }] },
      { "shows.0.date": "required", "shows.0.place": "required", "shows.0.url": "invalidUrl" },
    ],
    [
      "a private link for tickets",
      {
        ...shows,
        shows: [
          {
            date: "2027-02-01",
            place: "Club Example",
            city: "",
            url: "https://app.example.com/l/AbCdEfGhIjKlMnOpQrStUg",
          },
        ],
      },
      { "shows.0.url": "privateLink" },
    ],
  ])("is refused with %s", (_name, draft, errors) => {
    expect(errorsOf(draft)).toEqual(errors);
  });

  it("is a page with one link that stands out at most, and each part once", () => {
    const page = { version: "1", look: "classic", accent: "#ff5a36" };
    const ok = (parts: PartDraft[], more = {}) =>
      pageInputSchema.safeParse({ ...page, ...more, parts }).success;
    expect(
      ok([
        { ...link, standsOut: true },
        { ...link, id: OTHER },
      ]),
    ).toBe(true);
    expect(
      ok([
        { ...link, standsOut: true },
        { ...link, id: OTHER, standsOut: true },
      ]),
    ).toBe(false);
    expect(ok([link, link])).toBe(false);
    expect(ok([listen])).toBe(true);
    expect(ok([listen, { ...listen, id: OTHER }])).toBe(false);
    expect(ok([], { accent: "red;}" })).toBe(false);
    expect(ok([], { look: "sleeve" })).toBe(false);
  });
});

it("a stored part comes back as it was typed", () => {
  for (const draft of [link, text, shows, release, booking, listen]) {
    const read = partInputSchema.parse(draft);
    const stored = {
      standsOut: false,
      title: null,
      note: null,
      url: null,
      email: null,
      shows: [],
      picture: null,
      track: null,
      heard: [],
      trackId: null,
      ...read,
    };
    const back = draftOf(stored);
    expect(partInputSchema.parse(back)).toEqual(read);
  }
});

describe("the preview", () => {
  const shown = (draft: PartDraft, of: EditorTrack | null = null) =>
    shownParts([previewPart(draft, { picture: null, track: of, heard: [HEARD] })], {
      today: "2027-01-01",
      now: new Date("2027-01-01T12:00:00Z"),
    });

  it("shows a link and a booking as soon as they have a title", () => {
    expect(shown({ ...link, title: "", url: "" })).toEqual([]);
    expect(shown({ ...link, url: "shop.exa" })).toHaveLength(1);
    expect(shown({ ...booking, email: "" })).toHaveLength(1);
  });

  it("shows the dates that are complete", () => {
    const two = [...shows.shows, { date: "2027-02-02", place: "", city: "", url: "" }];
    expect(shown({ ...shows, shows: two })).toMatchObject([{ shows: [{ date: "2027-02-01" }] }]);
  });

  it("shows what visitors get while a private link is in a field", () => {
    const secret = "https://soundcloud.com/nova/slow-tide/s-SeCrEt42";
    expect(shown({ ...link, url: secret })).toEqual([]);
    const tickets = { ...shows, shows: [{ ...SHOW, url: secret }] };
    expect(shown(tickets)).toMatchObject([{ shows: [{ date: "2027-02-01", url: null }] }]);
  });

  it("shows a release only while its track is out", () => {
    expect(shown(release, track)).toMatchObject([
      { title: "Night Drive", picture: track.artworkUrl },
    ]);
    expect(shown(release, { ...track, isOut: false })).toEqual([]);
    expect(shown(release)).toEqual([]);
  });

  it("shows what can be heard in the part that plays it, and nowhere else", () => {
    expect(shown(listen)).toMatchObject([{ kind: "listen", tracks: [HEARD] }]);
    expect(previewPart(link, { picture: null, track: null, heard: [HEARD] }).heard).toEqual([]);
  });
});

describe("what the list says about a part", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  const standing = (draft: PartDraft, of: EditorTrack | null = null, hasSound = true) =>
    standingOf(draft, { track: of, hasSound, today: "2027-01-10", now });

  it("says of a player whether there is something to hear", () => {
    expect(standing(listen)).toEqual({ is: "shown" });
    expect(standing(listen, null, false)).toEqual({ is: "noSound" });
  });

  it.each<[PartDraft, EditorTrack | null, object]>([
    [link, null, { is: "shown" }],
    [{ ...link, isOn: false, standsOut: true }, null, { is: "off" }],
    [{ ...link, standsOut: true }, null, { is: "standsOut" }],
    [
      { ...link, standsOut: true, url: "soundcloud.com/nova/slow-tide/s-SeCrEt42" },
      null,
      { is: "privateLink" },
    ],
    [{ ...link, showFrom: "2027-01-11" }, null, { is: "waits", day: "2027-01-11" }],
    [{ ...link, showFrom: "2027-01-10" }, null, { is: "shown" }],
    [{ ...link, hideAfter: "2027-01-09" }, null, { is: "over", day: "2027-01-09" }],
    [{ ...link, hideAfter: "2027-01-10" }, null, { is: "until", day: "2027-01-10" }],
    [release, track, { is: "shown" }],
    [release, { ...track, isOut: false }, { is: "notOut" }],
    [release, null, { is: "empty" }],
    [shows, null, { is: "shown" }],
    [{ ...shows, shows: [{ ...SHOW, url: "https://" }] }, null, { is: "shown" }],
    [{ ...shows, shows: [] }, null, { is: "noDates" }],
    [
      { ...shows, shows: [{ date: "2026-12-01", place: "Club", city: "", url: "" }] },
      null,
      { is: "noDates" },
    ],
  ])("says of part %#", (draft, of, expected) => {
    expect(standing(draft, of)).toEqual(expected);
  });
});

it("looks for links only in words that are short enough", () => {
  const note = `https://soundcloud.com/nova/slow-tide/s-SeCrEt42 ${"x".repeat(1000)}`;
  const read = partInputSchema.safeParse({ ...text, note });
  expect(read.error?.issues.map((issue) => issue.message)).toEqual(["tooLong"]);
});

it("a draft has the full address once a short link was opened", () => {
  const short = "https://on.soundcloud.com/mix";
  const full = "https://soundcloud.com/nova/mix";
  const opened = { [short]: full };
  expect(withOpenedLinks({ ...link, url: " on.soundcloud.com/mix" }, opened)).toEqual({
    ...link,
    url: full,
  });
  const dates = [
    { date: "2027-02-01", place: "Club Example", city: "", url: short },
    { date: "2027-02-02", place: "Club Example", city: "", url: "" },
  ];
  expect(withOpenedLinks({ ...shows, shows: dates }, opened)).toEqual({
    ...shows,
    shows: [{ ...dates[0], url: full }, dates[1]],
  });
  // Somebody typed on while the save ran.
  const newer = { ...link, url: `${short}-2` };
  expect(withOpenedLinks(newer, opened)).toEqual(newer);
  expect(withOpenedLinks(text, opened)).toBe(text);
});
