import { contrast, type HexColor } from "../color";
import { withoutPrivateLinks } from "../private-links";

/*
 * The looks an artist can choose for their page (ADR-0010). A new one is a
 * name here, a value of the enum in the database and a design in
 * components/artist-page/looks.
 */

/** "classic" has a small round photo, "headliner" a big one with the name on it. */
export const PAGE_LOOKS = ["classic", "headliner"] as const;
export type PageLook = (typeof PAGE_LOOKS)[number];
export const DEFAULT_LOOK: PageLook = "classic";

/** Colours to start from. An artist may pick any other. */
export const ACCENTS = ["#ff5a36", "#ffd166", "#63e0c4", "#ff8fb8", "#f4f1ec"] as const;
export const DEFAULT_ACCENT: HexColor = ACCENTS[0];

const LIGHT_INK: HexColor = "#ffffff";
/** The dark of the design, and black for the few colours between on which that is too pale. */
const DARK_INKS: readonly HexColor[] = ["#0d0b0c", "#000000"];
const READABLE = 4.5;

/** Words on a colour: dark or light, whichever reads better. */
export function inkOn(color: HexColor): HexColor {
  const light = contrast(color, LIGHT_INK);
  const dark = DARK_INKS.find((ink) => contrast(color, ink) >= Math.max(READABLE, light));
  return dark ?? LIGHT_INK;
}

const LINE_MAX = 200;
const LINES_MAX = 4;

/**
 * The line or two under the name. They come from the profile, whose text may
 * be 2,000 characters long: then its beginning, up to a sentence or a word.
 */
export function shortLine(bio: string | null): string | null {
  const lines = withoutPrivateLinks(bio ?? "")
    .split("\n")
    .map((line) => line.trim());
  const filled = lines.filter((line) => line !== "");
  if (filled.length === 0) return null;
  const whole = filled.slice(0, LINES_MAX).join("\n");
  const letters = Array.from(whole);
  if (letters.length <= LINE_MAX) return filled.length > LINES_MAX ? `${whole}…` : whole;
  const start = letters.slice(0, LINE_MAX).join("");
  const sentence = /^[\s\S]*[.!?](?=\s)/.exec(start)?.[0];
  if (sentence && sentence.length > LINE_MAX / 2) return sentence;
  const word = /^[\s\S]*\S(?=\s)/.exec(start)?.[0];
  return `${word && word.length > LINE_MAX / 2 ? word : start}…`;
}
