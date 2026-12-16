"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { cn } from "@/lib/utils";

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
  sessionId,
  initial,
  disabled,
}: {
  action: (state: WillPlayState, formData: FormData) => Promise<WillPlayState>;
  sessionId: string;
  initial: Answer | null;
  /** The artist is previewing the page. */
  disabled: boolean;
}) {
  const t = useTranslations("listen.willPlay");
  const [state, formAction, pending] = useActionState(action, {
    status: "idle",
    answer: initial,
  });
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="sid" value={sessionId} />
      <p id="will-play-label" className="font-pixel text-lg">
        {t("question")}
      </p>
      <div role="group" aria-labelledby="will-play-label" className="flex flex-wrap gap-2">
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
                "pixel-box min-h-11 border px-4 py-2 font-pixel text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60",
                chosen
                  ? answer === "yes"
                    ? "border-success bg-success text-background"
                    : "border-primary bg-primary text-primary-foreground"
                  : "bg-card hover:bg-muted",
              )}
            >
              {t(`answers.${answer}`)}
            </button>
          );
        })}
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {state.status === "saved" ? t("saved") : null}
        {state.status === "error" ? (
          <span className="text-destructive">{t(`errors.${state.error}`)}</span>
        ) : null}
      </p>
    </form>
  );
}
