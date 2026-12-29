"use client";

import { useTranslations } from "next-intl";
import { AnswerButton } from "@/components/listen/answer-button";
import { POOL_REACTIONS } from "@/server/domain/pool-reactions";
import type { Answered, ReactionState } from "./actions";
import { useDoing } from "./pool-visit";

/** "Like" and "I'd play it" under a track. */
export function Reactions({
  entryId,
  action,
  initial,
  title,
}: {
  entryId: string;
  action: (state: ReactionState, formData: FormData) => Promise<Answered<ReactionState>>;
  initial: { like: boolean; wouldPlay: boolean };
  title: string;
}) {
  const t = useTranslations("pool.reactions");
  // The buttons stay usable while a press is saved, and the one with the focus keeps it.
  const [state, press] = useDoing("reaction", entryId, action, { ...initial, gone: false });
  return (
    <form action={press} className="flex flex-col gap-2">
      <div role="group" aria-label={t("label", { track: title })} className="flex flex-wrap gap-2">
        {POOL_REACTIONS.map((reaction) => (
          <AnswerButton
            key={reaction}
            name="reaction"
            value={reaction}
            label={t(reaction)}
            chosen={state[reaction]}
            good
            compact
            disabled={false}
          />
        ))}
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:-mt-2">
        {state.gone ? t("gone") : null}
      </p>
    </form>
  );
}
