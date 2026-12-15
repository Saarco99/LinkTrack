import { useTranslations } from "next-intl";
import type messages from "@/i18n/messages/en.json";

type FormErrorCode = keyof (typeof messages)["forms"]["errors"];

/**
 * Turns an error code from a Server Action into text. Unknown codes fall back
 * to a generic message instead of showing a raw key.
 */
export function useErrorText() {
  const t = useTranslations("forms.errors");
  return (code: string | undefined): string | undefined => {
    if (code === undefined) return undefined;
    return t.has(code as FormErrorCode) ? t(code as FormErrorCode) : t("generic");
  };
}
