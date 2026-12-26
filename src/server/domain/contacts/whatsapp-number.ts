import "server-only";
import {
  getCountries,
  getCountryCallingCode,
  getExampleNumber,
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
  type PhoneNumber,
} from "libphonenumber-js/max";
import examples from "libphonenumber-js/mobile/examples";
import type { PhoneCountry } from "@/lib/phone-code";
import { countryCodes } from "./countries";
import { storedWhatsAppNumber, type Normalized } from "./normalize";

/*
 * Reading a phone number as people write it needs every country's numbering
 * plan (a leading 0 goes in Britain and stays in Italy), so that part is
 * libphonenumber's. The plans are large, so "server-only" keeps this module out
 * of the browser: the build fails when a client component reaches it. Code that
 * only handles stored numbers uses `storedWhatsAppNumber`.
 */

export type WhatsAppNumberError = "phone_needs_country" | "phone_other_country" | "invalid_phone";

const LINK_HOSTS: ReadonlySet<string> = new Set([
  "wa.me",
  "www.wa.me",
  "api.whatsapp.com",
  "web.whatsapp.com",
]);

// Marks that chat apps put around a copied number; they show as nothing.
const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu;

// Arabic and Persian digits; the last four bits are the digit.
const ARABIC_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/gu;

// Digits and what people put between them. Anything else, such as "ext. 5" or a
// second number after a comma, is more than one number.
const NUMBER_TEXT = /^[+\d\s()./\-\u2010-\u2015]*\d[\s)]*$/u;

// "664 123456/7" is extension 7, or a second number that ends in 7.
const EXTENSION = /^[^/]*\/\s*\d{1,2}$/;

/**
 * Canonical form: E.164, `+` and digits only. Without a country code the text
 * can have several readings, also abroad: a spreadsheet drops the "+" and
 * leaves "4915…". It is stored only when one sensible reading is left, and
 * refused otherwise: a wrong guess opens a chat with a stranger.
 *
 * `picked`: the artist chose the country for this number, next to the field, so
 * a mobile number of that country needs no second look. A contact's Country
 * says where they live, not where their number is from.
 *
 * `codeTaken`: the number was written with its code, and the form shows the two
 * apart. Then the code belongs in front of the text, whatever its digits look
 * like: "46 354 21 85" is a number in the Swedish town with area code 046.
 */
export function normalizeWhatsAppNumber(
  input: string,
  country: string | null = null,
  { picked = false, codeTaken = false }: { picked?: boolean; codeTaken?: boolean } = {},
): Normalized<string, WhatsAppNumberError> {
  // Exported spreadsheets carry an apostrophe before a leading "+" (writeCsv).
  let text = input.normalize("NFKC").replace(INVISIBLE, "").trim().replace(/^'/, "");
  const linked = numberInLink(text);
  if (linked === null) return { ok: false, error: "invalid_phone" };
  text = (linked ?? text)
    .replace(/^tel:/i, "")
    .replace(ARABIC_DIGITS, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(/[\s.]+$/, "")
    // Programs that take a column of numbers for sums write "447700900123.0".
    .replace(/^(\+?\d+)\.0+$/, "$1")
    .trim();
  if (!NUMBER_TEXT.test(text) || EXTENSION.test(text)) {
    return { ok: false, error: "invalid_phone" };
  }
  // "(+44) 7700 …" and "(0044 7700) …": the brackets say nothing here.
  if (/^\(\s*(?:\+|00)/.test(text)) text = text.replace("(", "").replace(")", " ").trim();

  const home = country !== null && isSupportedCountry(country) ? country : undefined;
  const unclear = picked ? "phone_other_country" : "phone_needs_country";
  const whole = codeTaken && home ? withCode(text, home) : undefined;
  const found = whole ? [whole] : readings(text, home, picked);
  if (found === null) {
    return { ok: false, error: unclear };
  }
  const valid = found.filter((number) => number.isValid());
  // A number the plans do not know yet still counts when nothing else fits.
  const values = new Set(
    (valid.length > 0 ? valid : found.filter((number) => number.isPossible())).map(
      (number) => number.number,
    ),
  );
  const [only] = values;
  if (only === undefined) return { ok: false, error: "invalid_phone" };
  if (values.size > 1) return { ok: false, error: unclear };
  // What is stored has to read the same again: every later save of the contact
  // checks it. Canada's plan takes a number without its area code.
  const again = parse(only);
  if (again?.number !== only || !again.isPossible()) return { ok: false, error: "invalid_phone" };
  // The library takes some lengths that no full number has.
  return storedWhatsAppNumber(only);
}

/** The text behind the country's code; undefined when that makes no number, or has a code twice. */
function withCode(text: string, home: CountryCode): PhoneNumber | undefined {
  if (/^\(?(?:\+|00)/.test(text)) return undefined;
  const code = getCountryCallingCode(home);
  const digits = text.replace(/\D/g, "");
  const number = parse(`+${code}${digits}`);
  if (number?.isValid()) return number;
  // Typed over with the code in it: "447700900123" next to +44.
  if (digits.startsWith(code) && parse(`+${digits}`)?.isValid()) return undefined;
  return number?.isPossible() ? number : undefined;
}

/** Every sensible reading of the text; null when the country code has to come first. */
function readings(
  text: string,
  home: CountryCode | undefined,
  picked: boolean,
): PhoneNumber[] | null {
  const digits = text.replace(/\D/g, "");
  if (text.startsWith("+")) return numbers(parse(`+${digits}`));
  const homeCode = home && getCountryCallingCode(home);
  if (/^\(?0/.test(text)) {
    // "00" is how most of the world dials "+", and the library knows the others,
    // such as Australia's 0011. "001" is both: "+1", or Hong Kong's "+".
    const abroad = /^00(?!11)/.test(digits) ? parse(`+${digits.slice(2)}`) : undefined;
    if (abroad?.countryCallingCode === homeCode && abroad?.isValid()) return [abroad];
    const local = home && parse(text, home);
    return abroad || home ? numbers(abroad, local) : null;
  }
  if (home === undefined) return null;
  const local = parse(text, home);
  const full = parse(`+${digits}`);
  if (!full?.isPossible()) return numbers(local);
  // Its own country's code in front: a full number, not a landline after one more code.
  if (full.countryCallingCode === homeCode) {
    // The form shows a picked code in front of the digits, so that is how they
    // read, unless only the shorter reading is a mobile number.
    if (picked && local?.isValid() && !isMobile(full)) return [local];
    return full.isValid() && !(local && isMobile(local)) ? [full] : numbers(full, local);
  }
  // Another country's number is never stored without its "+": one digit too many
  // in a number from home can make one.
  if (local && isMobile(local) && (picked || isWrittenForHome(text, full, local))) return [local];
  return local?.isValid() && !full.isValid() ? [local] : null;
}

/** Spaces and brackets show it: "518-461-7460" starts with an area code, not with Peru's 51. */
function isWrittenForHome(text: string, full: PhoneNumber, local: PhoneNumber): boolean {
  const first = /^\(?\s*(\d+)[^\d]/.exec(text)?.[1];
  if (first === undefined) return false;
  if (first !== full.countryCallingCode) return true;
  return text.startsWith("(") && local.formatNational().startsWith(`(${first})`);
}

function isMobile(number: PhoneNumber): boolean {
  const type = number.getType();
  return type === "MOBILE" || type === "FIXED_LINE_OR_MOBILE";
}

const numbers = (...found: (PhoneNumber | undefined)[]): PhoneNumber[] =>
  found.filter((number) => number !== undefined);

function parse(text: string, defaultCountry?: CountryCode): PhoneNumber | undefined {
  // `extract: false`: the whole field is the number, not a number inside a sentence.
  const number = parsePhoneNumberFromString(text, { defaultCountry, extract: false });
  const spelling = number && oneSpelling(number);
  return spelling === number?.number ? number : parsePhoneNumberFromString(spelling ?? "");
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
function oneSpelling({ countryCallingCode, nationalNumber, number }: PhoneNumber): string {
  if (countryCallingCode === "54" && /^[1-8]\d{9}$/.test(nationalNumber)) {
    return `+549${nationalNumber}`;
  }
  if (countryCallingCode === "52" && /^1\d{10}$/.test(nationalNumber)) {
    return `+52${nationalNumber.slice(1)}`;
  }
  return number;
}

/** With spaces, as people read it: `+44 7700 900123`. */
export function formatWhatsAppNumber(stored: string): string {
  return parsePhoneNumberFromString(stored)?.formatInternational() ?? stored;
}

/**
 * A stored number as the form shows it: the country, and the rest without the
 * code. Whole, without a country, when the form would not read it back the same.
 */
export function splitWhatsAppNumber(stored: string): { country: string; number: string } {
  const whole = { country: "", number: stored };
  const parsed = parsePhoneNumberFromString(stored);
  if (parsed === undefined) return whole;
  const code = parsed.countryCallingCode;
  const country =
    parsed.country ?? phoneCountries().find((one) => one.code === code && one.main)?.value;
  if (country === undefined || !countryCodes.has(country)) return whole;
  const number = parsed.formatInternational().replace(`+${code}`, "").trim();
  const again = normalizeWhatsAppNumber(number, country, { picked: true, codeTaken: true });
  return again.ok && again.value === stored ? { country, number } : whole;
}

/** The countries to pick a code from; the form adds their names. */
export function phoneCountries(): Omit<PhoneCountry, "label">[] {
  return PHONE_COUNTRIES;
}

/** For each code that several countries share, the one shown for a pasted number. */
const MAIN_COUNTRY: Partial<Record<string, CountryCode>> = {
  "1": "US",
  "7": "RU",
  "39": "IT",
  "44": "GB",
  "47": "NO",
  "61": "AU",
  "212": "MA",
  "262": "RE",
  "290": "SH",
  "358": "FI",
  "590": "GP",
  "599": "CW",
};

const PHONE_COUNTRIES = getCountries()
  .filter((country) => countryCodes.has(country))
  .map((country) => ({
    value: country as string,
    code: getCountryCallingCode(country) as string,
    main: isMainCountry(country),
    example: exampleOf(country),
  }));

function isMainCountry(country: CountryCode): boolean {
  const main = MAIN_COUNTRY[getCountryCallingCode(country) as string];
  return main === undefined || main === country;
}

function exampleOf(country: CountryCode): string {
  const example = getExampleNumber(country, examples);
  return example?.formatInternational().replace(`+${example.countryCallingCode}`, "").trim() ?? "";
}
