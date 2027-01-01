"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { LeaveQuestion } from "@/components/leave-question";
import { discardUnsavedWork } from "@/lib/unsaved-work";
import { useVisit } from "./use-visit";

/** For the pages of somebody who is signed in. */
export function TellVisit({ sessionId }: { sessionId: string }) {
  const t = useTranslations("notifications.leave");
  const [leave, setLeave] = useState<{ go: () => void } | null>(null);
  useVisit(sessionId, (go) => setLeave({ go }));
  return (
    <LeaveQuestion
      open={leave !== null}
      words={{ title: t("title"), text: t("text"), stay: t("stay"), leave: t("leave") }}
      onStay={() => setLeave(null)}
      onLeave={() => {
        discardUnsavedWork();
        setLeave(null);
        leave?.go();
      }}
    />
  );
}
