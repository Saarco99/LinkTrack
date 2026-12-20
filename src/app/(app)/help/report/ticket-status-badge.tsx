import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { TicketStatus } from "@/server/domain/support-tickets";

const VARIANTS = { open: "outline", answered: "success", closed: "secondary" } as const;

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  const t = useTranslations("tickets.status");
  return <Badge variant={VARIANTS[status]}>{t(status)}</Badge>;
}
