import { PROFILE_LINK_NAMES, type ProfileLinkName } from "../artist-profile";
import type { HexColor } from "../color";
import { isPrivateLink } from "../private-links";
import type { PageLook } from "./looks";
import type { ShownPart } from "./parts";

/** Everything an artist page shows, for visitors and for the preview in the editor alike. */
export interface ArtistPageView {
  address: string;
  name: string;
  /** A line or two under the name (`shortLine`). */
  line: string | null;
  /** The artist's picture, on this server. */
  picture: string | null;
  profiles: { name: ProfileLinkName; url: string }[];
  look: PageLook;
  accent: HexColor;
  parts: ShownPart[];
}

export const pagePath = (address: string): string => `/@${address}`;
/** Where a visitor says that something is wrong with the page. */
export const reportPath = (address: string): string => `${pagePath(address)}/report`;

/** Where the page says that somebody looked at it. */
export const visitPath = (address: string): string => `${pagePath(address)}/visit`;

/** Where the short of a track is heard from, and where the page says that somebody heard it. */
export const soundPath = (address: string, entryId: string, version: string): string =>
  `${pagePath(address)}/sound/${entryId}?v=${version}`;
export const heardPath = (address: string, entryId: string): string =>
  `${pagePath(address)}/heard/${entryId}`;

/** The profile links that may be on a public page: nothing that was meant for a few people. */
export const publicProfiles = (
  links: Partial<Record<ProfileLinkName, string>>,
): ArtistPageView["profiles"] =>
  PROFILE_LINK_NAMES.flatMap((name) => {
    const url = links[name];
    return url?.startsWith("https://") && !isPrivateLink(url) ? [{ name, url }] : [];
  });

const RTL = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/** The way a text runs, from its first letter; null when it has none. */
export function directionOf(text: string): "ltr" | "rtl" | null {
  const letter = /\p{L}/u.exec(text)?.[0];
  return letter === undefined ? null : RTL.test(letter) ? "rtl" : "ltr";
}

/** Writing that breaks between any two letters. */
const NO_SPACES =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}]/u;
/** Widths of capital letters in the narrow poster font and in a system font, in em. A little too wide, so that words fit. */
const POSTER_LETTER = 0.5;
const WIDE_POSTER_LETTER = 0.72;
const SYSTEM_LETTER = 0.74;
const SQUARE_LETTER = 1;
const SQUARES_IN_A_ROW = 4;
/** A name up to this length gets the full size. */
const SHORT_NAME = 16;

const widthOfLetter = (letter: string): number => {
  if (/[mw]/i.test(letter)) return WIDE_POSTER_LETTER;
  return /[\u0020-\u024f]/.test(letter) ? POSTER_LETTER : SYSTEM_LETTER;
};
const widthOf = (word: string): number => {
  const letters = Array.from(word);
  if (NO_SPACES.test(word)) return Math.min(letters.length, SQUARES_IN_A_ROW) * SQUARE_LETTER;
  return letters.reduce((sum, letter) => sum + widthOfLetter(letter), 0);
};

/**
 * For a name as large as a poster. `fit`: the font size at which its longest
 * word fills a line, in line widths. `share`: how much of the full size a
 * name of this length gets, so that a long one does not fill the screen.
 * `lead`: the height of a line, with room for marks above capital letters.
 */
export function nameFit(name: string): { fit: number; share: number; lead: number } {
  const longest = Math.max(1, ...name.split(/[\s-]+/).map(widthOf));
  const length = Array.from(name).length;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    fit: round(1 / longest),
    share: round(Math.min(1, Math.sqrt(SHORT_NAME / Math.max(1, length)))),
    lead: /\p{M}/u.test(name.normalize("NFD")) ? 1.2 : 0.9,
  };
}
