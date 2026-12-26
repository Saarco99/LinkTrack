import { describe, expect, it } from "vitest";
import { searchPhoneCountries, takeCountryCode, type PhoneCountry } from "./phone-code";

const country = (value: string, code: string, main = true): PhoneCountry => ({
  value,
  code,
  main,
  label: value,
  example: "",
});
const countries = [
  country("CA", "1", false),
  country("DE", "49"),
  country("GB", "44"),
  country("GG", "44", false),
  country("IT", "39"),
  country("PT", "351"),
  country("RU", "7"),
  country("US", "1"),
];

describe("takeCountryCode", () => {
  it.each([
    ["+44 7700 900123", "GB", "7700 900123"],
    ["+447700900123", "GB", "7700900123"],
    ["0044 7700 900123", "GB", "7700 900123"],
    ["(+44) 7700 900123", "GB", "7700 900123"],
    ["+44-7700-900123", "GB", "7700-900123"],
    ["\u202a+44 7700 900123", "GB", "7700 900123"],
    ["+44 (0)7700 900123", "GB", "(0)7700 900123"],
    ["+351 912 345 678", "PT", "912 345 678"],
    ["+39 06 1234 5678", "IT", "06 1234 5678"],
    ["+1 212 555 0123", "US", "212 555 0123"],
    ["+44", "GB", ""],
  ])("splits %s", (text, picked, number) => {
    expect(takeCountryCode(text, "", countries)).toEqual({ country: picked, number });
  });

  it("keeps the picked country when it shares the code", () => {
    expect(takeCountryCode("+1 416 555 0123", "CA", countries)?.country).toBe("CA");
    expect(takeCountryCode("+44 7700 900123", "GG", countries)?.country).toBe("GG");
    expect(takeCountryCode("+44 7700 900123", "CA", countries)?.country).toBe("GB");
  });

  it.each([
    "7700 900123",
    "07700 900123",
    "447700900123",
    "+",
    "+4",
    "+35",
    "+999 123",
    "",
    // Dialled from Australia, the US and Hong Kong: only the server knows these.
    "0011 44 7700 900123",
    "001 44 7700 900123",
    "https://wa.me/447700900123",
    // Other digits: the server reads them.
    "+\u0664\u0664 7700 900123",
  ])("leaves %j alone", (text) => {
    expect(takeCountryCode(text, "", countries)).toBeNull();
  });
});

describe("searchPhoneCountries", () => {
  const named = [
    { ...country("AU", "61"), label: "Australia" },
    { ...country("CI", "225"), label: "Côte d’Ivoire" },
    { ...country("DE", "49"), label: "Germany" },
    { ...country("GB", "44"), label: "United Kingdom" },
    { ...country("GG", "44", false), label: "Guernsey" },
    { ...country("NL", "31"), label: "Netherlands" },
    { ...country("UA", "380"), label: "Ukraine" },
    { ...country("US", "1"), label: "United States" },
  ];
  const found = (query: string) => searchPhoneCountries(query, named).map(({ value }) => value);

  it("finds by name, with or without accents", () => {
    expect(found("germ")).toEqual(["DE"]);
    expect(found("COTE D'IV")).toEqual(["CI"]);
    expect(found("kingdom")).toEqual(["GB"]);
  });

  it("puts the two-letter code and names that start with the text first", () => {
    expect(found("us")).toEqual(["US", "AU"]);
    expect(found("g")).toEqual(["DE", "GG", "GB"]);
  });

  it("knows the names people use", () => {
    expect(found("UK")).toEqual(["GB", "UA"]);
    expect(found("USA")).toEqual(["US"]);
    expect(found("england")).toEqual(["GB"]);
    expect(found("holland")).toEqual(["NL"]);
  });

  it("finds by country code, the main country first", () => {
    for (const query of ["44", "+44", "0044", " +44 "]) expect(found(query)).toEqual(["GB", "GG"]);
    expect(found("4")).toEqual(["DE", "GB", "GG"]);
  });

  it("shows everything without a query and nothing for nonsense", () => {
    expect(found("  ")).toHaveLength(8);
    expect(found("zzz")).toEqual([]);
    expect(found("+")).toHaveLength(8);
  });
});
