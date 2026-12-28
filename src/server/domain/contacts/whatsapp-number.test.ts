import { getCountries, getExampleNumber, type CountryCode } from "libphonenumber-js/max";
import examples from "libphonenumber-js/mobile/examples";
import { describe, expect, it } from "vitest";
import { takeCountryCode } from "@/lib/phone-code";
import { countryCodes } from "./countries";
import { storedWhatsAppNumber, whatsAppMatchKey } from "./normalize";
import { numberSearchDigits } from "./number-search";
import {
  formatWhatsAppNumber,
  normalizeWhatsAppNumber,
  phoneCountries,
  splitWhatsAppNumber,
} from "./whatsapp-number";

// 07700 900000 to 900999 and 555-0100 to 0199 are set aside for fiction.
const MARA = "+447700900123";

const read = (input: string, country: string | null = null) => {
  const result = normalizeWhatsAppNumber(input, country);
  return result.ok ? result.value : result.error;
};

describe("normalizeWhatsAppNumber", () => {
  it.each([
    "+44 7700 900123",
    "+44 (0)7700 900123",
    "+4407700900123",
    "0044 7700 900123",
    "+44-7700-900.123",
    "+44 7700 900123.",
    "(+44) 7700 900123",
    "(0044) 7700 900123",
    "(+44 7700) 900123",
    "(+447700900123)",
    "(+44) (0)7700 900123",
    "+\u0664\u0664 \u0667\u0667\u0660\u0660 \u0669\u0660\u0660\u0661\u0662\u0663",
    "\u202a+44 7700 900123\u202c",
    "'+447700900123",
    "tel:+447700900123",
    "https://wa.me/447700900123",
    "wa.me/447700900123?text=hi",
    "https://api.whatsapp.com/send?phone=447700900123&text=hi",
  ])("stores %s in one spelling", (input) => {
    expect(read(input)).toBe(MARA);
  });

  it("reads numbers from around the world", () => {
    expect(read("+1 (212) 555-0123")).toBe("+12125550123");
    expect(read("+972 50-123-4567")).toBe("+972501234567");
    expect(read("+49 1512 3456789")).toBe("+4915123456789");
    expect(read("+55 11 91234-5678")).toBe("+5511912345678");
    expect(read("+91 98765 43210")).toBe("+919876543210");
    expect(read("+234 803 123 4567")).toBe("+2348031234567");
    // The first 0 is part of the number in these countries.
    expect(read("+39 06 1234 5678")).toBe("+390612345678");
    expect(read("+225 07 12 34 56 78")).toBe("+2250712345678");
  });

  it("reads a number without its country code with the contact's country", () => {
    expect(read("07700 900123", "GB")).toBe(MARA);
    expect(read("447700900123", "GB")).toBe(MARA);
    expect(read("050-123-4567", "IL")).toBe("+972501234567");
    // A country code in the number wins over the contact's country.
    expect(read("+44 7700 900123", "DE")).toBe(MARA);
  });

  it("asks for the country code instead of guessing", () => {
    expect(read("07700 900123")).toBe("phone_needs_country");
    expect(read("447700900123")).toBe("phone_needs_country");
  });

  it("does not add a second country code to a number that lost its +", () => {
    expect(read("4915123456789", "DE")).toBe("+4915123456789");
    expect(read("6281234567890", "ID")).toBe("+6281234567890");
    expect(read("5215512345678", "MX")).toBe("+525512345678");
    // An Italian number that starts like Italy's own code.
    expect(read("391 234 5678", "IT")).toBe("+393912345678");
  });

  it("leaves out the decimals that some programs add to a column of numbers", () => {
    expect(read("447700900123.0", "GB")).toBe(MARA);
    expect(read("+447700900123.00")).toBe(MARA);
    expect(read("62812345678.0", "ID")).toBe("+62812345678");
    expect(read("972541234567.0", "IL")).toBe("+972541234567");
  });

  it("sees the country's own code in brackets too", () => {
    expect(read("(49) 151 23456789", "DE")).toBe("+4915123456789");
    expect(read("(52) 1 55 1234 5678", "MX")).toBe("+525512345678");
  });

  it("asks when the digits are a full number in another country", () => {
    // The library's own example numbers: a fictional one is no full number to it.
    expect(read("447400123456", "DE")).toBe("phone_needs_country");
    expect(read("(44) 7400 123456", "DE")).toBe("phone_needs_country");
    expect(read("44-7400-123456", "DE")).toBe("phone_needs_country");
    expect(read("33612345678", "IT")).toBe("phone_needs_country");
    expect(read("31612345678", "AT")).toBe("phone_needs_country");
    expect(read("13054320367", "CN")).toBe("phone_needs_country");
    // Myanmar: +95 162603 with its code already in front, or +95 95162603.
    expect(read("95162603", "MM")).toBe("phone_needs_country");
    expect(read("0316 12345678", "AT")).toBe("+4331612345678");
  });

  it("does not turn a mistyped number from home into a foreign one", () => {
    // One digit too many or too few, and each makes a full number elsewhere.
    expect(read("(737) 952-92465", "US")).toBe("phone_needs_country");
    expect(read("7912 345 6789", "GB")).toBe("phone_needs_country");
    expect(read("612 345 6789", "ES")).toBe("phone_needs_country");
    expect(read("431 23 456", "NO")).toBe("phone_needs_country");
  });

  it("takes spaces and brackets as a sign of a number written for home", () => {
    expect(read("518-461-7460", "US")).toBe("+15184617460");
    expect(read("130 5432 0367", "CN")).toBe("+8613054320367");
    expect(read("954 446 687", "PE")).toBe("+51954446687");
    expect(read("(51) 98765-4321", "BR")).toBe("+5551987654321");
  });

  it("keeps Brazil's area code 55, which looks like Brazil's own code", () => {
    for (const input of ["55 99123-4567", "55991234567", "(55) 99123-4567", "055 99123-4567"]) {
      expect(read(input, "BR"), input).toBe("+5555991234567");
    }
    expect(read("5555991234567", "BR")).toBe("+5555991234567");
    expect(read("55 3221-1234", "BR")).toBe("+555532211234");
  });

  it("reads what each country dials to call abroad", () => {
    expect(read("011 44 7700 900123", "US")).toBe(MARA);
    expect(read("011 52 1 55 1234 5678", "CA")).toBe("+525512345678");
    expect(read("0011 65 9123 4567", "AU")).toBe("+6591234567");
    expect(read("0011 44 7400 123456", "AU")).toBe("+447400123456");
    expect(read("001 65 9123 4567", "HK")).toBe("+6591234567");
    expect(read("0055 51 97209-7281", "BR")).toBe("+5551972097281");
    expect(read("001 212 555 0123", "DE")).toBe("+12125550123");
    expect(read("(212) 555-0123", "US")).toBe("+12125550123");
    expect(read("1 212 555 0123", "US")).toBe("+12125550123");
  });

  it("reads every country's mobile numbers, and never as another number", () => {
    const countries = getCountries().flatMap((country) => {
      const example = getExampleNumber(country, examples);
      const value = example && read(example.number);
      return example && value ? [{ country, example, value }] : [];
    });
    expect(countries.length).toBeGreaterThan(200);
    const asked: string[] = [];
    for (const { country, example, value } of countries) {
      expect(storedWhatsAppNumber(value), country).toEqual({ ok: true, value });
      expect(read(example.number.slice(1), country), country).toBe(value);
      const national = read(example.formatNational(), country);
      if (national === "phone_needs_country") asked.push(country);
      else expect(national, country).toBe(value);
      for (const other of ["AT", "BR", "DE", "GB", "ID", "IT", "US"]) {
        const digits = read(example.number.slice(1), other);
        if (digits.startsWith("+")) expect(digits, `${country} in ${other}`).toBe(value);
      }
    }
    // As people write it at home, a number is read and not questioned.
    expect(asked).toEqual([]);
  });

  it("keeps one spelling for the countries with two", () => {
    expect(read("+54 11 2345-6789")).toBe("+5491123456789");
    expect(read("+54 9 11 2345-6789")).toBe("+5491123456789");
    expect(read("+52 1 55 1234 5678")).toBe("+525512345678");
    expect(read("+52 55 1234 5678")).toBe("+525512345678");
  });

  it("refuses what is no full phone number", () => {
    for (const input of [
      "+44",
      "+44 7700",
      // The library takes these for possible; the database would refuse them.
      "+49 1234",
      "+49 12345678901234",
      "+447700900123456789",
      "+999 1234567",
      "call me",
      "mara@example.com",
      "Mara +44 7700 900123",
      "+44 7700 900123 ext. 5",
      "https://wa.me/message/ABCDEF",
      "https://example.com/447700900123",
      "https://wa.me/",
      "+43 664 123456/7",
      "+44 7700 900123, +44 7700 900124",
    ]) {
      expect(read(input, "GB"), input).toBe("invalid_phone");
    }
    // No area code. Canada's plan would take it, and refuse it when read again.
    expect(read("555-0123", "CA")).toBe("invalid_phone");
    expect(read("00973586", "AU")).toBe("invalid_phone");
  });

  it("gives a form that the stored check accepts, and stays the same when read again", () => {
    for (const input of ["+44 7700 900123", "+54 11 2345-6789", "+52 1 55 1234 5678"]) {
      const stored = read(input);
      expect(storedWhatsAppNumber(stored)).toEqual({ ok: true, value: stored });
      expect(read(stored)).toBe(stored);
    }
  });
});

describe("formatWhatsAppNumber", () => {
  it("spaces the number the way people read it", () => {
    expect(formatWhatsAppNumber(MARA)).toBe("+44 7700 900123");
    expect(formatWhatsAppNumber("not a number")).toBe("not a number");
  });
});

describe("whatsAppMatchKey", () => {
  it("matches Brazil's mobile numbers with and without the 9", () => {
    expect(whatsAppMatchKey("+553188887777")).toBe("+5531988887777");
    expect(whatsAppMatchKey("+5531988887777")).toBe("+5531988887777");
    // A landline has no such 9.
    expect(whatsAppMatchKey("+553132345678")).toBe("+553132345678");
    expect(whatsAppMatchKey(MARA)).toBe(MARA);
  });
});

describe("numberSearchDigits", () => {
  it("finds a number however it is spaced, and ignores names", () => {
    expect(numberSearchDigits("+44 7700 900")).toBe("447700900");
    expect(numberSearchDigits("07700 900123")).toBe("7700900123");
    expect(numberSearchDigits("+44 (0)7700 900123")).toBe("447700900123");
    expect(numberSearchDigits("+52 1 55 1234 5678")).toBe("525512345678");
    expect(numberSearchDigits("123")).toBeNull();
    expect(numberSearchDigits("Studio 54321")).toBeNull();
    expect(numberSearchDigits("%")).toBeNull();
  });
});

describe("a number typed next to a picked country", () => {
  const readPicked = (input: string, country: string) => {
    const result = normalizeWhatsAppNumber(input, country, { picked: true });
    return result.ok ? result.value : result.error;
  };

  it("reads the plain local digits of every country in the list", () => {
    const refused: string[] = [];
    for (const { value: country } of phoneCountries()) {
      const example = getExampleNumber(country as CountryCode, examples);
      if (!example) continue;
      const stored = read(example.number);
      for (const typed of [example.nationalNumber, example.formatNational()]) {
        if (readPicked(typed, country) !== stored) refused.push(`${country} ${typed}`);
      }
    }
    expect(refused).toEqual([]);
  });

  it("lets a number with its own country code win", () => {
    expect(readPicked("+44 7700 900123", "DE")).toBe(MARA);
    expect(readPicked("0044 7700 900123", "DE")).toBe(MARA);
    expect(readPicked("447700900123", "GB")).toBe(MARA);
  });

  it("does not turn another country's full number into a local one", () => {
    expect(readPicked("447400123456", "DE")).toBe("phone_other_country");
  });
});

describe("digits typed next to a picked country that start like its code", () => {
  const typed = (number: string, country: string) => {
    const result = normalizeWhatsAppNumber(number, country, { picked: true });
    return result.ok ? result.value : result.error;
  };

  it("reads them as the form shows them, with the code in front", () => {
    expect(typed("46 354 21 85", "SE")).toBe("+46463542185");
    expect(typed("4902 1662126", "DE")).toBe("+4949021662126");
  });

  it("takes a mobile number that was typed with its code for what it is", () => {
    expect(typed("4915123456789", "DE")).toBe("+4915123456789");
    expect(typed("447700900123", "GB")).toBe(MARA);
  });

  it("never asks for a country that is already picked", () => {
    for (const { value } of phoneCountries()) {
      for (const digits of ["390575314", "4915123456789", "447400123456", "33612345678"]) {
        expect(typed(digits, value)).not.toBe("phone_needs_country");
      }
    }
  });
});

describe("a full number that the form split into country and rest", () => {
  /** What the form does with a pasted number, and what the server then stores. */
  const paste = (full: string) => {
    const taken = takeCountryCode(full, "", listed);
    if (!taken) return read(full);
    const result = normalizeWhatsAppNumber(taken.number, taken.country, {
      picked: true,
      codeTaken: true,
    });
    return result.ok ? result.value : result.error;
  };
  const listed = phoneCountries().map((country) => ({ ...country, label: country.value }));

  it.each([
    // The digits after the code start like a code themselves.
    ["+46 46 354 21 85", "+46463542185"],
    ["+48 48 648 46 33", "+48486484633"],
    ["+49 4902 1662126", "+4949021662126"],
    ["+358 3 58755872", "+358358755872"],
    ["+7 495 123 45 67", "+74951234567"],
    ["+43 2984 30771", "+43298430771"],
    ["+61 2 4718 1111", "+61247181111"],
    ["+1 658 555 0123", "+16585550123"],
    ["+44 (0)7700 900123", MARA],
  ])("stores %s as it was pasted", (full, stored) => {
    expect(paste(full)).toBe(stored);
  });

  it("stores the same as the whole number, for landlines and mobiles of every country", () => {
    // The same numbers on every run.
    let seed = 20261226;
    const digit = () => {
      seed = (seed * 48271) % 2147483647;
      return String(seed % 10);
    };
    const changed: string[] = [];
    let checked = 0;
    for (const { code } of listed) {
      for (let attempt = 0; attempt < 15; attempt++) {
        const length = 7 + (attempt % 5);
        const full = `+${code} ${Array.from({ length }, digit).join("")}`;
        const whole = read(full);
        // No country has numbers that go on with 00: there it is how "+" is dialled.
        if (!whole.startsWith("+") || full.includes(" 00")) continue;
        checked++;
        // A code written twice makes no known number, and one without the second code does.
        if (paste(full) === `+${full.split(" ")[1]}` && full.includes(` ${code}`)) continue;
        if (paste(full) !== whole) changed.push(`${full}: ${paste(full)} instead of ${whole}`);
      }
    }
    expect(checked).toBeGreaterThan(500);
    expect(changed).toEqual([]);
  });

  it("reads a whole number with 00 in front as it is", () => {
    const result = normalizeWhatsAppNumber("001 212 555 0123", "DE", {
      picked: true,
      codeTaken: true,
    });
    expect(result).toEqual({ ok: true, value: "+12125550123" });
  });

  it("still reads what was typed over it", () => {
    const typed = (number: string) =>
      normalizeWhatsAppNumber(number, "GB", { picked: true, codeTaken: true });
    expect(typed("07700 900123")).toEqual({ ok: true, value: MARA });
    expect(typed("447700900123")).toEqual({ ok: true, value: MARA });
    expect(typed("+49 1512 3456789")).toEqual({ ok: true, value: "+4915123456789" });
  });
});

describe("splitWhatsAppNumber", () => {
  it("gives the country and the number without its code", () => {
    expect(splitWhatsAppNumber(MARA)).toEqual({ country: "GB", number: "7700 900123" });
    expect(splitWhatsAppNumber("+12125550123")).toEqual({ country: "US", number: "212 555 0123" });
  });

  it("saves an unchanged number as the same number, for every country", () => {
    const changed: string[] = [];
    for (const country of getCountries()) {
      const example = getExampleNumber(country, examples);
      const stored = example && read(example.number);
      if (!stored?.startsWith("+")) continue;
      const { country: picked, number } = splitWhatsAppNumber(stored);
      const again = normalizeWhatsAppNumber(number, picked || null, {
        picked: picked !== "",
        codeTaken: picked !== "",
      });
      if (!again.ok || again.value !== stored) changed.push(`${country} ${stored}`);
    }
    expect(changed).toEqual([]);
  });

  it("keeps a number whole when its country is not in the list", () => {
    expect(splitWhatsAppNumber("+99912345678")).toEqual({ country: "", number: "+99912345678" });
    expect(splitWhatsAppNumber("")).toEqual({ country: "", number: "" });
  });
});

describe("phoneCountries", () => {
  it("lists countries the contact form knows, each with a code and an example", () => {
    const list = phoneCountries();
    expect(list.length).toBeGreaterThan(235);
    expect(list.find(({ value }) => value === "GB")).toMatchObject({ code: "44", main: true });
    for (const { value, code } of list) {
      expect(countryCodes.has(value), value).toBe(true);
      expect(code, value).toMatch(/^[1-9]\d{0,2}$/);
    }
  });

  it("names one main country for each code", () => {
    const list = phoneCountries();
    for (const code of new Set(list.map((country) => country.code))) {
      expect(list.filter((c) => c.code === code && c.main).length, code).toBe(1);
    }
    expect(list.find((c) => c.code === "1" && c.main)?.value).toBe("US");
    expect(list.find((c) => c.code === "7" && c.main)?.value).toBe("RU");
  });
});
