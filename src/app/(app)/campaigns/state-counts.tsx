import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { MESSAGE_STATES, type MessageState } from "@/server/domain/message-state";

/** One badge per message state in use, in lifecycle order. */
export async function StateCounts({ states }: { states: Partial<Record<MessageState, number>> }) {
  const t = await getTranslations("campaigns");
  return (
    <ul className="flex flex-wrap gap-1">
      {MESSAGE_STATES.filter((state) => (states[state] ?? 0) > 0).map((state) => (
        <li key={state}>
          <Badge variant={state === "failed" ? "destructive" : "secondary"}>
            {t("stateCount", { state: t(`states.${state}`), count: states[state] ?? 0 })}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
