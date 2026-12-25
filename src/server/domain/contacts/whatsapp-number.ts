import "server-only";
import {
  getCountryCallingCode,
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
  type PhoneNumber,
} from "libphonenumber-js";
import { storedWhatsAppNumber, type Normalized } from "./normalize";

/*
 * Reading a phone number as people write it needs every country's numbering
 * plan (a leading 0 goes in Britain and stays in Italy), so that part is
 * libphonenumber's. The plans are large, so "server-only" keeps this module out
 * of the browser: the build fails when a client component reaches it. Code that
 * only handles stored numbers uses `storedWhatsAppNumber`.
 */

export type WhatsAppNumberError = "phone_needs_country" | "invalid_phone";

const LINK_HOSTS: ReadonlySet<string> = new Set([
  "wa.me",
  "www.wa.me",
  "api.whatsapp.com",
  "web.whatsapp.com",
]);

// Marks that chat apps put around a copied number; they show as nothing.
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu;

/**
 * Canonical form: E.164, `+` and digits only. A number without its country
 * code is read with the contact's country. It is refused when that is unknown,
 * and when the digits also make a full number somewhere else: guessing would
 * open a chat with a stranger.
 */
export function normalizeWhatsAppNumber(
  input: string,
  country: string | null = null,
): Normalized<string, WhatsAppNumberError> {
  // Exported spreadsheets carry an apostrophe before a leading "+" (writeCsv).
  let text = input.normalize("NFKC").replace(INVISIBLE, "").trim().replace(/^'/, "");
  const linked = numberInLink(text);
  if (linked === null) return { ok: false, error: "invalid_phone" };
  text = (linked ?? text).replace(/^tel:/i, "").trim();
  const home = country !== null && isSupportedCountry(country) ? country : undefined;
  const homeCode = home && getCountryCallingCode(home);
  // "(+44) 7700 …", and "00" or North America's "011", which people dial for "+".
  text = text.replace(/^\(\s*(\+|00)\s*(\d{1,3})\s*\)/, "$1$2 ").replace(/^00/, "+");
  if (homeCode === "1") text = text.replace(/^011/, "+");

  if (text.startsWith("+")) return stored(parse(text));
  if (!/\d/.test(text)) return { ok: false, error: "invalid_phone" };
  if (home === undefined) return { ok: false, error: "phone_needs_country" };

  const local = parse(text, home);
  // Spreadsheets drop the "+", so "4915…" can be a full number already. A 0 or
  // an area code in brackets comes first only in a number written for home.
  const full = /^[0(]/.test(text) ? undefined : parse(`+${text}`);
  const fits = full?.isValid() || (full?.isPossible() && !local?.isValid());
  if (!fits) return stored(local);
  return full?.countryCallingCode === homeCode
    ? stored(full)
    : { ok: false, error: "phone_needs_country" };
}

/** The library accepts some lengths that no full number has, so the stored form has the last word. */
function stored(number: PhoneNumber | undefined): Normalized<string, WhatsAppNumberError> {
  if (!number?.isPossible() || number.ext) return { ok: false, error: "invalid_phone" };
  return storedWhatsAppNumber(oneSpelling(number));
}

function parse(text: string, defaultCountry?: CountryCode): PhoneNumber | undefined {
  // `extract: false`: the whole field is the number, not a number inside a sentence.
  return parsePhoneNumberFromString(withoutOldMexicanOne(text), { defaultCountry, extract: false });
}

/** The number in a WhatsApp link; `undefined` when it is no link, `null` when the link has none. */
function numberInLink(text: string): string | null | undefined {
  if (!/^(?:https?:\/\/)?[a-z.]+\.(?:me|com)\//i.test(text)) return undefined;
  const url = URL.parse(/^https?:/i.test(text) ? text : `https://${text}`);
  if (url === null || !LINK_HOSTS.has(url.hostname)) return null;
  const digits = url.hostname.endsWith("wa.me")
    ? url.pathname.slice(1).replace(/\/$/, "")
    : (url.searchParams.get("phone") ?? "");
  // WhatsApp writes these without "+", always with the country code.
  return /^\+?\s?\d+$/.test(digits) ? `+${digits.replace(/\D/g, "")}` : null;
}

/*
 * Two countries write one mobile number in two ways, and an opt-out recorded
 * for one spelling has to match the other. WhatsApp's help page on the
 * international format (read 2026-12-25) wants a 9 after Argentina's +54 and a
 * 1 after Mexico's +52. Mexico dropped that 1 in 2019, so numbers are kept
 * without it and only the chat link puts it back. Brazil's two spellings are
 * both kept as given, see `whatsAppMatchKey`.
 */
function withoutOldMexicanOne(text: string): string {
  return /^\+\s*52\D*1(?:\D*\d){10}\D*$/.test(text) ? text.replace(/^\+\s*52\D*1/, "+52 ") : text;
}

function oneSpelling({ countryCallingCode, nationalNumber, number }: PhoneNumber): string {
  return countryCallingCode === "54" && /^[1-8]\d{9}$/.test(nationalNumber)
    ? `+549${nationalNumber}`
    : number;
}

/** With spaces, as people read it: `+44 7700 900123`. */
export function formatWhatsAppNumber(stored: string): string {
  return parsePhoneNumberFromString(stored)?.formatInternational() ?? stored;
}
