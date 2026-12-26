/** A country in the list next to a phone number. Holds no numbering plan: those stay on the server. */
export interface PhoneCountry {
  /** ISO 3166-1 alpha-2, like `GB`. */
  value: string;
  label: string;
  /** Without the "+", like `44`. */
  code: string;
  /** The first choice among the countries with the same code, such as the US for 1. */
  main: boolean;
  /** A mobile number as people write it after the code. */
  example: string;
}

// What a full number starts with. After "00", a 1 can also be how Australia
// ("0011") or Hong Kong ("001") dials abroad, so the server reads those.
// Copied numbers can carry marks that show as nothing.
const FULL_NUMBER = /^[\s(\u200b-\u200f\u202a-\u202e\u2066-\u2069]*(?:\+|00(?!1))/u;

/**
 * Takes the country code off a number written with one, so that it is not there
 * twice: "+44 7700 900123" is GB and "7700 900123". `null` when the text has no
 * complete code. A picked country with the same code stays: Canada and the US
 * both have 1.
 */
export function takeCountryCode(
  text: string,
  picked: string,
  countries: readonly PhoneCountry[],
): { country: string; number: string } | null {
  const start = FULL_NUMBER.exec(text);
  if (start === null) return null;
  const rest = text.slice(start[0].length);
  // Arabic and other digits: the server knows how to read them.
  if (/(?![0-9])\p{Nd}/u.test(rest)) return null;
  // No code is the beginning of another, so at most one length fits.
  for (const length of [1, 2, 3]) {
    const code = rest.replace(/\D/g, "").slice(0, length);
    if (code.length < length) return null;
    const sharing = countries.filter((country) => country.code === code);
    const country = sharing.find(({ value }) => value === picked) ?? sharing.find((c) => c.main);
    if (country === undefined) continue;
    const afterCode = new RegExp(`^\\D*${[...code].join("\\D*")}`).exec(rest)?.[0].length ?? 0;
    return { country: country.value, number: rest.slice(afterCode).replace(/^[\s).-]+/, "") };
  }
  return null;
}

/** What people type for a country besides its name in the list and its two letters. */
const ALSO_CALLED: Partial<Record<string, readonly string[]>> = {
  AE: ["uae", "emirates"],
  CD: ["drc"],
  CI: ["ivory coast"],
  CZ: ["czech republic"],
  GB: ["uk", "great britain", "britain", "england", "scotland", "wales"],
  MM: ["burma"],
  NL: ["holland"],
  TR: ["turkey"],
  US: ["usa", "america"],
};

/** Matches a name, a two-letter code or a country code, the closest first. */
export function searchPhoneCountries<T extends PhoneCountry>(
  query: string,
  countries: readonly T[],
): T[] {
  const text = plain(query);
  const digits = /^(?:\+|00)?(\d*)$/.exec(text)?.[1];
  const rank = ({ value, label, code, main }: T): number => {
    if (digits !== undefined) {
      if (!code.startsWith(digits)) return 0;
      return code === digits && main ? 3 : main ? 2 : 1;
    }
    const name = plain(label);
    const others = ALSO_CALLED[value] ?? [];
    if (value.toLowerCase() === text || others.includes(text)) return 3;
    if (name.startsWith(text)) return 2;
    return name.includes(text) || others.some((other) => other.startsWith(text)) ? 1 : 0;
  };
  if (text === "" || digits === "") return [...countries];
  // The sort is stable, so equal matches keep the order of the list.
  return countries
    .map((country) => ({ country, rank: rank(country) }))
    .filter((found) => found.rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .map(({ country }) => country);
}

const plain = (text: string) =>
  text.trim().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("’", "'").toLowerCase();
