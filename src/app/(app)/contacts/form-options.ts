import "server-only";
import { getLocale } from "next-intl/server";
import { countryCodes } from "@/server/domain/contacts/countries";
import type { ContactFormOptions } from "./contact-form";

/**
 * Country and time zone choices, built on the server and passed to the form:
 * the browser's ICU data can differ from the server's, which would break
 * hydration. A stored value the runtime no longer lists is kept as a choice.
 */
export async function contactFormOptions(current: {
  timezone: string | null;
}): Promise<ContactFormOptions> {
  const locale = await getLocale();
  const regionNames = new Intl.DisplayNames([locale], { type: "region" });
  const countries = [...countryCodes]
    .map((code) => ({ value: code, label: regionNames.of(code) ?? code }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));

  const zones = new Set(Intl.supportedValuesOf("timeZone"));
  zones.add("UTC");
  if (current.timezone) zones.add(current.timezone);
  const timezones = [...zones]
    .sort()
    .map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }));
  return { countries, timezones };
}
