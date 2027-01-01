import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import messages from "@/i18n/messages/en.json";
import { PAGE_LOOKS } from "@/server/domain/artist-page/looks";
import type { ArtistPageView } from "@/server/domain/artist-page/view";
import { artistPageDocument, pageBody } from "./document";
import { pageTextsOf, type PageTexts } from "./texts";

const t = createTranslator({ locale: "en", messages, namespace: "artistPage.page" });
const texts: PageTexts = pageTextsOf(t, "en");
const now = new Date("2026-06-01T12:00:00Z");
const visit = {
  nonce: "abc123",
  origin: "https://linktrack.example.com",
  listed: true,
  card: "/@nova.lights/card?v=1a2b3c",
};
const EVIL = `<img src=x onerror="alert('1')">`;

const view: ArtistPageView = {
  address: "nova.lights",
  name: "Nova Lights",
  line: "Late night music\nfrom a small room",
  picture: "/artist-picture/abcdefghijklmnopqrstuv",
  profiles: [{ name: "soundcloud", url: "https://soundcloud.com/linktrack-seed" }],
  look: "classic",
  accent: "#ff5a36",
  parts: [
    {
      id: "p1",
      kind: "link",
      title: "Radio show",
      note: "Every Friday",
      url: "https://radio.example.com/?a=1&b=2",
      picture: null,
      standsOut: true,
    },
    {
      id: "p2",
      kind: "release",
      title: "Night Drive",
      note: "Out now",
      picture: "/@nova.lights/picture/p2",
      stores: [
        { name: "Bandcamp", url: "https://nova.bandcamp.com/track/night" },
        { name: null, url: "https://shop.example.com/night" },
      ],
    },
    {
      id: "p3",
      kind: "shows",
      title: "Shows",
      shows: [
        {
          date: "2026-06-05",
          place: "Club Example",
          city: "Berlin",
          url: "https://t.example.com/1",
        },
        { date: "2027-01-02", place: "Tiny Bar", city: null, url: null },
      ],
    },
    { id: "p4", kind: "text", title: "Hello", text: "One line\nand another" },
    { id: "p5", kind: "booking", title: "Bookings" },
    {
      id: "p6",
      kind: "listen",
      title: "Hear it",
      tracks: [{ id: "t1", title: "Slow Tide", sound: "/@nova.lights/sound/t1?v=1", seconds: 45 }],
    },
  ],
};
const page = (changes: Partial<ArtistPageView> = {}, options = {}) =>
  artistPageDocument({ ...view, ...changes }, { texts, now, dir: "ltr", visit, ...options });

describe.each(PAGE_LOOKS)("the page in the look %s", (look) => {
  const shown = page({ look });

  it("shows every part", () => {
    for (const text of [
      "Nova Lights",
      "Radio show",
      "Every Friday",
      "Night Drive",
      "Bandcamp",
      ">Listen<",
      "Club Example",
      "Tickets",
      "Tiny Bar",
      "Saturday",
      "Bookings",
    ]) {
      expect(shown).toContain(text);
    }
    expect(shown.match(/<h1/g)).toHaveLength(1);
  });

  it("keeps the line breaks of the artist, and adds none", () => {
    expect(shown).toContain(">Late night music\nfrom a small room</bdi></p>");
    expect(shown).toContain(">One line\nand another</bdi></p>");
  });

  it("says nothing to the sites it leads to", () => {
    const outside = shown.match(/<a\s[^>]*href="https:[^>]*>/g) ?? [];
    expect(outside.length).toBe(5);
    for (const link of outside) expect(link).toContain('rel="noreferrer nofollow ugc');
    expect(shown).toContain('href="https://radio.example.com/?a=1&amp;b=2"');
  });

  it("loads nothing from anywhere else", () => {
    expect(shown.match(/(?:src|url)[=(]"?https?:/g)).toBeNull();
    expect(Buffer.byteLength(shown)).toBeLessThan(40_000);
  });

  it("makes text of everything an artist can type", () => {
    const evil = page({
      look,
      name: EVIL,
      line: EVIL,
      parts: [
        {
          id: "1",
          kind: "link",
          title: EVIL,
          note: EVIL,
          url: `https://e.example.com/"><script>`,
          picture: null,
          standsOut: false,
        },
        {
          id: "2",
          kind: "release",
          title: EVIL,
          note: EVIL,
          picture: null,
          stores: [{ name: EVIL, url: "https://e.example.com" }],
        },
        {
          id: "3",
          kind: "shows",
          title: EVIL,
          shows: [{ date: "2026-06-05", place: EVIL, city: EVIL, url: null }],
        },
        { id: "4", kind: "text", title: EVIL, text: EVIL },
        { id: "5", kind: "booking", title: EVIL },
      ],
    });
    expect(evil).not.toContain("<img src=x");
    expect(evil.match(/<script/g)).toHaveLength(1);
  });

  it("keeps the address for bookings back until somebody asks", () => {
    expect(shown).not.toContain("mailto:");
    expect(shown).toContain('action="/@nova.lights/booking/p5#booking"');
    const asked = page({ look }, { booking: { partId: "p5", email: "book+me@example.com" } });
    expect(asked).toContain('id="booking" href="mailto:book+me@example.com"');
    expect(asked).not.toContain("<form");
  });

  it("is there without a photo, a word or a part", () => {
    const empty = page({ look, picture: null, line: null, profiles: [], parts: [] });
    expect(empty).toContain("Nova Lights");
    expect(empty).not.toContain("<img");
    expect(empty).not.toContain("<nav");
    expect(empty).not.toContain('class="list"');
  });
});

describe("artistPageDocument", () => {
  it("runs in the direction of the name, then of the words, then of ours", () => {
    expect(page()).toContain('<html lang="en" dir="ltr">');
    expect(page({ name: "נובה" })).toContain('dir="rtl"');
    expect(page({ name: "303", line: "מוזיקה" })).toContain('<html lang="en" dir="rtl">');
    expect(page({ name: "303", line: null }, { dir: "rtl" })).toContain(
      '<html lang="en" dir="rtl">',
    );
  });

  it("tells search engines whether they may list it", () => {
    expect(page()).toContain('rel="canonical" href="https://linktrack.example.com/@nova.lights"');
    expect(page()).not.toContain("noindex");
    const hidden = page({}, { visit: { ...visit, listed: false } });
    expect(hidden).toContain('name="robots" content="noindex"');
    expect(hidden).not.toContain("canonical");
  });

  it("has a button to share that waits for its script", () => {
    expect(page()).toMatch(
      /<div[^>]*class="sh"[^>]*\shidden[^>]*data-address="https:\/\/linktrack.example.com\/@nova.lights"/,
    );
    expect(pageBody({ view, texts, now, booking: null }).toString()).not.toContain('class="sh"');
  });

  it("gives chats a picture from this server", () => {
    expect(page()).toContain(
      'property="og:image" content="https://linktrack.example.com/@nova.lights/card?v=1a2b3c"',
    );
    expect(page()).toContain('property="og:title" content="Nova Lights"');
    expect(page()).toContain('property="og:description" content="Late night music');
  });

  it("tells visitors that it counts them, and the preview counts nobody", () => {
    const preview = pageBody({ view, texts, now, booking: null }).toString();
    for (const shown of [page(), preview]) expect(shown).toContain("are counted, without cookies");
    expect(page()).toContain('data-visit="/@nova.lights/visit"');
    expect(preview).not.toContain("/visit");
  });

  it("has its only script outside the part that the preview in the editor shows", () => {
    expect(page()).toContain("<script");
    expect(pageBody({ view, texts, now, booking: null }).toString()).not.toContain("<script");
  });

  it("has a player that loads nothing by itself, and needs a script", () => {
    const shown = page();
    expect(shown).toContain('aria-label="Play Slow Tide"');
    expect(shown).toContain('data-sound="/@nova.lights/sound/t1?v=1"');
    expect(shown).toContain('data-heard="/@nova.lights/heard/t1"');
    expect(shown).toContain("0:45");
    expect(shown).not.toMatch(/<(?:audio|source)|preload="(?:auto|metadata)"/);
    expect(shown).toMatch(/<noscript\s*><style nonce="abc123">\s*\.hear\{display:none\}/);
    expect(shown).toContain("Visits and plays are counted");

    const silent = page({ parts: view.parts.filter((part) => part.kind !== "listen") });
    expect(silent).not.toMatch(/noscript|new Audio|plays are counted/);
    expect(silent).toContain("Visits are counted");
  });
});
