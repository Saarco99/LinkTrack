import "server-only";
import { getLocale } from "next-intl/server";
import { countryCodes } from "@/server/domain/contacts/countries";
import { phoneCountries } from "@/server/domain/contacts/whatsapp-number";
import type { ContactFormOptions } from "./contact-form";

/**
 * Country choices, built on the server and passed to the form:
 * the browser's ICU data can differ from the server's, which would break
 * hydration.
 */
export async function contactFormOptions(): Promise<ContactFormOptions> {
  const locale = await getLocale();
  const regionNames = new Intl.DisplayNames([locale], { type: "region" });
  const byName = (a: { label: string }, b: { label: string }) =>
    a.label.localeCompare(b.label, locale);
  const nameOf = (code: string) => regionNames.of(code) ?? code;
  const countries = [...countryCodes]
    .map((code) => ({ value: code, label: nameOf(code) }))
    .sort(byName);
  const withCodes = phoneCountries()
    .map((country) => ({ ...country, label: nameOf(country.value) }))
    .sort(byName);
  return { countries, phoneCountries: withCodes };
}
