export const locales = ["en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";

// Includes "iw", the legacy code some browsers still send for Hebrew.
const rtlLanguages = new Set(["ar", "ckb", "dv", "fa", "he", "iw", "ps", "ur", "yi"]);

export type Direction = "ltr" | "rtl";

export function getDirection(locale: string): Direction {
  const language = locale.toLowerCase().split(/[-_]/)[0] ?? "";
  return rtlLanguages.has(language) ? "rtl" : "ltr";
}
