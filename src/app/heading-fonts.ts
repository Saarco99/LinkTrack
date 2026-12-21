import localFont from "next/font/local";
import { cn } from "@/lib/utils";

/*
 * The heading fonts an artist can pick for their listening pages
 * (domain/listening-style.ts). They come with the `geist` package (SIL Open
 * Font License 1.1, see THIRD_PARTY.md) and are served from this origin like
 * the app's own fonts. Nothing is preloaded: a browser fetches a font only for
 * a page whose headings use it. Geist Sans and Geist Pixel Square, the other
 * two choices, are the app's own fonts (layout.tsx).
 */

const serif = localFont({
  src: "../../node_modules/geist/dist/fonts/geist-serif/GeistSerif-Regular.woff2",
  variable: "--font-heading-serif",
  weight: "400",
  preload: false,
  fallback: ["Times New Roman", "Times", "serif"],
});

const mono = localFont({
  src: "../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Regular.woff2",
  variable: "--font-heading-mono",
  weight: "400",
  preload: false,
  fallback: ["ui-monospace", "Menlo", "Courier New", "monospace"],
});

const dots = localFont({
  src: "../../node_modules/geist/dist/fonts/geist-pixel/GeistPixel-Circle.woff2",
  variable: "--font-heading-dots",
  weight: "500",
  preload: false,
  adjustFontFallback: false,
  fallback: ["ui-monospace", "Menlo", "monospace"],
});

/** The classes that define the fonts' variables, for the page's root element. */
export const headingFontVariables = cn(serif.variable, mono.variable, dots.variable);
