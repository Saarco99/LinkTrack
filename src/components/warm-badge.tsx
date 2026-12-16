import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** Marks a contact who usually listens to promos all the way through. */
export function WarmBadge({ className }: { className?: string }) {
  const t = useTranslations("contacts.warmth");
  return (
    <Badge
      variant="outline"
      title={t("badgeHint")}
      className={cn("border-success/60 bg-success/10 text-success", className)}
    >
      {t("badge")}
    </Badge>
  );
}
