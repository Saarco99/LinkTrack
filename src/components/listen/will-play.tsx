"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";
import { cn } from "@/lib/utils";
import { useListenVisit } from "./listen-visit";
import { usePageWord } from "./page-words";

const ANSWERS = ["yes", "maybe", "no"] as const;
type Answer = (typeof ANSWERS)[number];

export type WillPlayState =
  | { status: "idle" | "saved"; answer: Answer | null }
  | { status: "error"; answer: Answer | null; error: "unavailable" | "preview" };

/**
 * "Will you play it?" in one tap. Each button submits its own answer, so it
 * works with the keyboard and without typing anything else.
 */
export function WillPlay({
  action,
  initial,
  disabled,
  track,
}: {
  action: (state: WillPlayState, formData: FormData) => Promise<WillPlayState>;
  initial: Answer | null;
  /** The artist is previewing the page. */
  disabled: boolean;
  /** On a release: the track this answer is about. */
  track?: { id: string; name: string };
}) {
  const t = useTranslations("listen.willPlay");
  const visit = useListenVisit();
  const word = usePageWord();
  const [state, formAction, pending] = useActionState(action, {
    status: "idle",
    answer: initial,
  });
  const labelId = useId();
  const compact = track !== undefined;
  return (
    <form action={formAction} className={cn("flex flex-col", compact ? "gap-2" : "gap-3")}>
      <input type="hidden" name="sid" value={visit} />
      {track ? <input type="hidden" name="trackId" value={track.id} /> : null}
      <p id={labelId} className={compact ? "text-sm text-muted-foreground" : "font-pixel text-lg"}>
        {word("question", t("question"))}
        {track ? <span className="sr-only"> {track.name}</span> : null}
      </p>
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-2">
        {ANSWERS.map((answer) => {
          const chosen = state.answer === answer;
          return (
            <button
              key={answer}
              type="submit"
              name="willPlay"
              value={answer}
              aria-pressed={chosen}
              disabled={disabled || pending}
              className={cn(
                "pixel-box min-h-11 border py-2 font-pixel text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60",
                compact ? "px-3" : "px-4",
                chosen
                  ? answer === "yes"
                    ? "border-success bg-success/15 text-success"
                    : "border-primary-ink bg-primary/15 text-primary-ink"
                  : "bg-card hover:bg-muted",
              )}
            >
              {/* Only the words change: the answer sent stays yes, maybe or no. */}
              {word(answer, t(`answers.${answer}`))}
            </button>
          );
        })}
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {state.status === "saved" ? t("saved") : null}
        {state.status === "error" ? (
          <span className="text-destructive">{t(`errors.${state.error}`)}</span>
        ) : null}
      </p>
    </form>
  );
}
