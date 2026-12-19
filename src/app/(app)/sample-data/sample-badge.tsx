import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";

/** Marks fictional demo rows everywhere they appear. */
export async function SampleBadge() {
  const t = await getTranslations("sampleData");
  return (
    <Badge variant="outline" className="border-signal text-signal">
      {t("badge")}
    </Badge>
  );
}
