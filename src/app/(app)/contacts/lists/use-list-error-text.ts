import { useTranslations } from "next-intl";
import { useErrorText } from "@/components/use-error-text";

const LIST_ERRORS = ["required", "too_long", "invalid", "pick_someone", "pick_list"] as const;
type ListError = (typeof LIST_ERRORS)[number];

/** List names fail with snake_case codes; anything else uses the shared form errors. */
export function useListErrorText() {
  const t = useTranslations("contacts.lists.errors");
  const shared = useErrorText();
  return (code: string | undefined): string | undefined =>
    (LIST_ERRORS as readonly string[]).includes(code ?? "") ? t(code as ListError) : shared(code);
}
