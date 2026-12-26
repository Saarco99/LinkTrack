/*
 * The LinkTrack mark: one electronic kick drum as a DAW draws it, a sharp
 * first hit whose pitch drops as it fades, as a bold dark line on a glowing
 * orange tile. Drawn on a 64-unit square, as vector paths so it stays sharp
 * at every size. src/app/icon.svg holds the same drawing for browsers that
 * read the file directly.
 */
export const MARK_VIEWBOX = "0 0 64 64";
export const MARK_INK = "#140b04";
/** The tile's glow: bright at the centre, deeper orange at the edges. */
export const MARK_GLOW = [
  { part: "center", offset: "0", color: "#ffb056" },
  { part: "middle", offset: "0.55", color: "#f47a22" },
  { part: "edge", offset: "1", color: "#d9590c" },
] as const;
/** Where the glow is brightest, and how far it reaches. */
export const MARK_GLOW_CENTER = { cx: "50%", cy: "42%", r: "70%" } as const;
/** The kick's waveform, drawn as one line. */
export const KICK_LINE =
  "M7 32 L7.4 30.3 L7.7 25.5 L8.1 19.1 L8.4 15.8 L8.8 13.3 L9.1 11.5 L9.5 10.4 L9.9 10 L10.2 10.4 L10.6 11.5 L10.9 13.1 L11.3 15.2 L11.6 17.8 L12 20.6 L12.4 23.7 L12.7 26.9 L13.1 30.1 L13.4 33.3 L13.8 36.3 L14.1 39.1 L14.5 41.7 L14.9 43.9 L15.2 45.8 L15.6 47.4 L15.9 48.5 L16.3 49.3 L16.6 49.6 L17 49.6 L17.4 49.3 L17.7 48.6 L18.1 47.6 L18.4 46.4 L18.8 44.9 L19.1 43.2 L19.5 41.4 L19.9 39.5 L20.2 37.5 L20.6 35.4 L20.9 33.4 L21.3 31.4 L21.6 29.5 L22 27.7 L22.4 26 L22.7 24.4 L23.1 23 L23.4 21.8 L23.8 20.8 L24.1 19.9 L24.5 19.3 L24.9 18.8 L25.2 18.6 L25.6 18.5 L25.9 18.6 L26.3 18.9 L26.6 19.3 L27 19.9 L27.4 20.7 L27.7 21.5 L28.1 22.5 L28.4 23.5 L28.8 24.6 L29.1 25.8 L29.5 27 L29.9 28.2 L30.2 29.5 L30.6 30.7 L30.9 32 L31.3 33.2 L31.6 34.3 L32 35.4 L32.4 36.4 L32.7 37.4 L33.1 38.2 L33.4 39 L33.8 39.7 L34.1 40.3 L34.5 40.8 L34.9 41.2 L35.2 41.5 L35.6 41.6 L35.9 41.7 L36.3 41.7 L36.6 41.6 L37 41.4 L37.4 41.2 L37.7 40.8 L38.1 40.4 L38.4 39.9 L38.8 39.4 L39.1 38.7 L39.5 38.1 L39.9 37.4 L40.2 36.7 L40.6 35.9 L40.9 35.2 L41.3 34.4 L41.6 33.6 L42 32.9 L42.4 32.1 L42.7 31.4 L43.1 30.7 L43.4 30 L43.8 29.3 L44.1 28.7 L44.5 28.2 L44.9 27.6 L45.2 27.2 L45.6 26.7 L45.9 26.4 L46.3 26 L46.6 25.8 L47 25.6 L47.4 25.4 L47.7 25.3 L48.1 25.3 L48.4 25.3 L48.8 25.4 L49.1 25.5 L49.5 25.7 L49.9 25.9 L50.2 26.1 L50.6 26.4 L50.9 26.7 L51.3 27.1 L51.6 27.5 L52 27.9 L52.4 28.3 L52.7 28.8 L53.1 29.3 L53.4 29.7 L53.8 30.2 L54.1 30.7 L54.5 31.2 L54.9 31.7 L55.2 32.1 L55.6 32.6 L55.9 33 L56.3 33.5 L56.6 33.9 L57 34.2";
export const KICK_LINE_WIDTH = 3.8;
