import { useTranslations } from "next-intl";
import type messages from "@/i18n/messages/en.json";

type ContactErrorKey = keyof (typeof messages)["contacts"]["errors"];

/**
 * Contact rules return snake_case codes (src/server/domain/contacts), so they
 * have their own catalogue. Unknown codes fall back to a generic message.
 */
export function useContactErrorText() {
  const t = useTranslations("contacts.errors");
  return (code: string | undefined): string | undefined => {
    if (code === undefined) return undefined;
    return t.has(code as ContactErrorKey) ? t(code as ContactErrorKey) : t("generic");
  };
}
