import "server-only";
import { ilike, type SQL } from "drizzle-orm";
import { contact } from "@/server/db/schema";
import { numberSearchDigits } from "@/server/domain/contacts/number-search";

/** Finds a WhatsApp number however the search spaces it. */
export function numberSearch(query: string): SQL | undefined {
  const digits = numberSearchDigits(query);
  return digits === null ? undefined : ilike(contact.whatsappNumber, `%${digits}%`);
}
