/*
 * The two typefaces of the artist pages (THIRD_PARTY.md), served from
 * public/fonts like everything else on them: no page asks a font service.
 * The last one that has a letter wins, so Latin comes after Latin Extended,
 * which a browser then loads only for a name that needs it. Browsers keep the
 * files for a year (next.config.ts): a changed file needs a new name.
 */

const LATIN_EXT = {
  anton:
    "U+0,U+D,U+20,U+A0,U+100-130,U+132-151,U+154-181,U+186-18A,U+18E-194,U+196-1A1,U+1A4-1A5,U+1A9,U+1AC-1B9,U+1C0-1F5,U+1F8-21B,U+21E-220,U+222-223,U+226-233,U+237,U+23A-23E,U+241-24F,U+251,U+253-254,U+256-257,U+259,U+25B,U+260,U+263,U+265-266,U+268-26C,U+26F,U+272,U+275,U+27D-27E,U+283,U+288-28C,U+292,U+294-295,U+298,U+29D,U+2B0,U+2B7,U+2B9-2BA,U+2BC,U+2BE-2C0,U+2C7-2CC,U+2D7,U+2DD,U+2EE,U+300-301,U+303-304,U+306-309,U+30B-30C,U+30F,U+311,U+31B,U+323-326,U+328-329,U+32D-32E,U+330-331,U+1D7D,U+1DBB,U+1E00-1E95,U+1E97,U+1E9E,U+1EF2-1EF9,U+2020,U+20A1,U+20A3-20A4,U+20A6-20A7,U+20A9,U+20AB,U+20AD,U+20B1-20B2,U+20B5,U+20B9-20BA,U+20BC-20BD,U+2113,U+2C60-2C66,U+2C6D,U+2C72-2C73,U+A726-A727,U+A740-A741,U+A789-A78D,U+A7A8-A7AA,U+A7AD-A7AE,U+A7B2-A7B9",
  sans: "U+20,U+A0,U+100-107,U+10A-113,U+116-11B,U+11E-123,U+126-127,U+12A-12B,U+12E-130,U+132-133,U+136-137,U+139-13E,U+141-148,U+14A-14D,U+150-151,U+154-15B,U+15E-161,U+164-165,U+16A-17E,U+1CD-1CE,U+218-21B,U+237,U+2C7,U+2DD,U+300-304,U+306-308,U+30A-30C,U+326-328,U+1E80-1E85,U+1E9E,U+1EF2-1EF3",
};
const LATIN = {
  anton:
    "U+0,U+D,U+20-7E,U+A0-FF,U+131,U+152-153,U+1D5-1D8,U+1DB-1DC,U+1DE-1DF,U+1FA-1FB,U+22A-22D,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+300-304,U+308-30A,U+323,U+327,U+329,U+1E08-1E09,U+1E2E-1E2F,U+1E4C-1E4F,U+1EA0-1EA1,U+1EA4-1EAD,U+1EB8-1EB9,U+1EBE-1EC7,U+1ECC-1ECD,U+1ED0-1ED9,U+2009,U+200B,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2032-2033,U+2039-203A,U+2044,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215",
  sans: "U+20-7E,U+A0-A3,U+A5,U+A7-AB,U+AE-B0,U+B4,U+B6-B8,U+BA-BB,U+BF-FF,U+131,U+152-153,U+2C6,U+2DA,U+2DC,U+300-301,U+303-304,U+308,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2039-203A,U+20AC,U+2122,U+2191,U+2193,U+2212",
};

/** One file for all weights it says: a system font that fills in letters then gets the real weight. */
const face = (family: string, weights: string, file: string, range: string) =>
  `@font-face{font-family:"${family}";font-weight:${weights};font-display:swap;src:url(/fonts/${file}) format("woff2");unicode-range:${range}}`;

export const SANS = {
  css:
    face("Instrument Sans", "400 700", "instrument-sans-latin-ext-v1.woff2", LATIN_EXT.sans) +
    face("Instrument Sans", "400 700", "instrument-sans-latin-v1.woff2", LATIN.sans),
  preload: "/fonts/instrument-sans-latin-v1.woff2",
};
export const ANTON = {
  css:
    face("Anton", "400 900", "anton-latin-ext-v1.woff2", LATIN_EXT.anton) +
    face("Anton", "400 900", "anton-latin-v1.woff2", LATIN.anton),
  preload: "/fonts/anton-latin-v1.woff2",
};
export type PageFont = typeof SANS;
