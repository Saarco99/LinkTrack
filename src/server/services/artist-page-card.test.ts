import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_LOOKS } from "@/server/domain/artist-page/looks";
import type { ArtistPageView } from "@/server/domain/artist-page/view";
import { drawCard } from "./artist-page-card";

vi.mock("@/server/repositories/artist-picture", () => ({ findArtistPicture: vi.fn() }));
vi.mock("./artist-pages", () => ({ findArtistPage: vi.fn(), cardVersion: vi.fn() }));

// The program that draws asks a font service for letters it does not have.
const asked: string[] = [];
beforeEach(() => {
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (address: string | URL | Request, init?: RequestInit) => {
    const url = address instanceof Request ? address.url : String(address);
    if (url.startsWith("data:")) return real(address, init);
    asked.push(url);
    return Promise.reject(new Error("nothing outside"));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  asked.length = 0;
});

const view: ArtistPageView = {
  address: "nova-lights-4827",
  name: "Nova Lights",
  line: "Melodic house and late trains.",
  picture: null,
  profiles: [],
  look: "classic",
  accent: "#ff5a36",
  parts: [],
};
const host = "linktrack.example.com";

// Drawing is slow on a busy computer.
vi.setConfig({ testTimeout: 20_000 });

/** All of it red, as the artist's browser would send it. */
const photo = (format: "webp" | "jpeg") =>
  sharp({ create: { width: 512, height: 512, channels: 3, background: "#c81e1e" } })
    .toFormat(format)
    .toBuffer();

const NAMES = {
  short: "Nova Lights",
  long: "The Extraordinarily Long Name Of An Artist Who Never Stops Adding Words To It Until The End Of It",
  word: "Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamter",
  greek: "Ήλιος Νύχτα",
  hebrew: "נובה לייטס DJ",
  japanese: "夜の光",
  emoji: "Nova 🎧 Lights ❤️",
};

describe.each(PAGE_LOOKS)("the picture in chats in the look %s", (look) => {
  it.each(Object.entries(NAMES))("has room for a name: %s", async (kind, name) => {
    const line = kind === "hebrew" ? "מוזיקה מלודית ורכבות לילה" : view.line;
    const card = await drawCard({ ...view, look, name, line }, { file: null, host });
    const { format, width, height } = await sharp(card).metadata();
    expect({ format, width, height }).toEqual({ format: "jpeg", width: 1200, height: 630 });
    // WhatsApp leaves out pictures of more than 600 KB.
    expect(card.length).toBeLessThan(300_000);
    expect(asked).toEqual([]);
  });

  it.each(["webp", "jpeg"] as const)("shows a photo that is %s", async (format) => {
    const at = { left: look === "classic" ? 590 : 900, top: 200, width: 10, height: 10 };
    const colorOf = async (file: Buffer | null) => {
      const card = await drawCard({ ...view, look }, { file, host });
      const { channels } = await sharp(await sharp(card).extract(at).toBuffer()).stats();
      return channels.map(({ mean }) => Math.round(mean));
    };
    const [red, green] = await colorOf(await photo(format));
    expect(red).toBeGreaterThan(180);
    expect(green).toBeLessThan(50);
    expect((await colorOf(null))[0]).not.toBe(red);
  });
});
