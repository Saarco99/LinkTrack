import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { MERGE_FIELDS } from "@/server/domain/merge-fields";
import type { FieldLabels } from "./tag-text";

/** The name each field goes by on screen, on its tag and in every sentence about it. */
export function useFieldLabels(): FieldLabels {
  const t = useTranslations("campaigns.tags");
  return useMemo(
    () => Object.fromEntries(MERGE_FIELDS.map((field) => [field, t(field)])) as FieldLabels,
    [t],
  );
}
