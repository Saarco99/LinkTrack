"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { AnswerButton } from "@/components/listen/answer-button";
import { POOL_REACTIONS } from "@/server/domain/pool-reactions";
import type { ReactionState } from "./actions";

/** "Like" and "I'd play it" under a track. */
export function Reactions({
  action,
  initial,
  title,
}: {
  action: (state: ReactionState, formData: FormData) => Promise<ReactionState>;
  initial: { like: boolean; wouldPlay: boolean };
  title: string;
}) {
  const t = useTranslations("pool.reactions");
  const [state, press, pending] = useActionState(action, { ...initial, gone: false });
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
            disabled={pending}
          />
        ))}
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {state.gone ? t("gone") : null}
      </p>
    </form>
  );
}
