import "server-only";
import {
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
  type PhoneNumber,
} from "libphonenumber-js";
import type { Normalized } from "./normalize";

/*
 * Reading a phone number as people write it needs every country's numbering
 * plan (a leading 0 goes in Britain and stays in Italy), so that part is
 * libphonenumber's. The plans are large, so "server-only" keeps this module out
 * of the browser: the build fails when a client component reaches it. Code that only handles stored numbers uses `storedWhatsAppNumber`.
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
 * code is read with the contact's country, and refused when that is unknown:
 * guessing would open a chat with a stranger.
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
  // "00" is how most of the world dials "+".
  if (/^00/.test(text)) text = `+${text.slice(2)}`;
  text = withoutOldMexicanOne(text);

  const defaultCountry = country !== null && isSupportedCountry(country) ? country : undefined;
  if (!text.startsWith("+") && defaultCountry === undefined) {
    return { ok: false, error: /\d/.test(text) ? "phone_needs_country" : "invalid_phone" };
  }
  const parsed = parse(text, defaultCountry);
  if (!parsed?.isPossible() || parsed.ext) return { ok: false, error: "invalid_phone" };
  return { ok: true, value: oneSpelling(parsed) };
}

function parse(text: string, defaultCountry: CountryCode | undefined): PhoneNumber | undefined {
  // `extract: false`: the whole field is the number, not a number inside a sentence.
  return parsePhoneNumberFromString(text, { defaultCountry, extract: false });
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
 * without it and only the chat link puts it back.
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
